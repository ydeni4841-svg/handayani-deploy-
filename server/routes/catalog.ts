import type { RequestHandler, Router } from 'express';
import { makeId } from '../store.ts';
import { requireAuth } from '../security.ts';
import { HttpError, auditFor, handle } from './http.ts';
import { insertAudit } from '../repositories/accounts.ts';
import { selectRows, writeRow } from '../neon-store.ts';
import { lockKey, runSqlWrite } from './sql-runner.ts';
import { SAFE_SLUG_PATTERN, UNIT_RELEASING_STAGES, UNIT_STATUSES, isUploadedPublicImageUrl, parseOptionalNumber, slugifyHouseType, toSafeSlug } from './shared.ts';
import { roundCurrency } from '../../src/shared/domain.ts';
import { houseTypeSchema, updateHouseTypeSchema } from '../../src/shared/validation.ts';
import type { HouseType, HouseUnit, Project } from '../../src/shared/types.ts';

/**
 * Tahap 5a migrasi SQL — katalog produk: proyek, tipe rumah, dan unit. Kontrak API tidak berubah.
 */

export interface CatalogRouteDeps {
  requireAdminPermission: (...permissions: string[]) => RequestHandler[];
}

type UnitStatus = (typeof UNIT_STATUSES)[number];

export function registerCatalogRoutes(router: Router, deps: CatalogRouteDeps): void {
  const admin = [requireAuth, ...deps.requireAdminPermission('manage_products')];

  // ---------------------------------------------------------------- Proyek
  router.put('/admin/projects/:id', ...admin, handle(async (req, res) => {
    const result = await runSqlWrite(async (tx) => {
      const [project] = await selectRows(tx, 'hck_projects', { where: 'id = $1', params: [req.params.id], forUpdate: true });
      if (!project) throw new HttpError(404, 'Proyek tidak ditemukan.');
      const body = req.body ?? {};
      const updated: Project = {
        ...project,
        name: body.name ?? project.name,
        tagline: body.tagline ?? project.tagline,
        description: body.description ?? project.description,
        address: body.address ?? project.address,
        city: body.city ?? project.city,
        latitude: body.latitude !== undefined ? Number(body.latitude) : project.latitude,
        longitude: body.longitude !== undefined ? Number(body.longitude) : project.longitude,
        accessDirections: body.accessDirections ?? project.accessDirections,
        legalityNote: body.legalityNote ?? project.legalityNote,
        status: body.status ?? project.status,
        updatedAt: new Date().toISOString(),
      };
      await writeRow(tx, 'hck_projects', updated);
      const audit = await insertAudit(tx, auditFor(req, {
        action: 'UPDATE_PROJECT',
        entity: 'Project',
        entityId: project.id,
        beforeData: { name: project.name, address: project.address, legalityNote: project.legalityNote },
        afterData: { name: updated.name, address: updated.address, legalityNote: updated.legalityNote },
      }));
      return { project: updated, audit };
    });
    res.json({ project: result.project });
  }, 'Slug proyek sudah digunakan.'));

  router.post('/admin/projects', ...admin, handle(async (req, res) => {
    const body = req.body ?? {};
    const name = String(body.name || '').trim();
    if (!name) throw new HttpError(400, 'Nama proyek wajib diisi.');
    // Audit navigasi F-1: slug menjadi tujuan tautan publik /produk/:slug. Slug mentah seperti "../login"
    // dulu membelokkan tombol "Detail Tipe & Unit" ke halaman lain.
    const requestedSlug = typeof body.slug === 'string' ? body.slug.trim() : '';
    if (body.slug !== undefined && body.slug !== '' && (typeof body.slug !== 'string' || requestedSlug.length > 80 || !SAFE_SLUG_PATTERN.test(requestedSlug))) {
      throw new HttpError(400, 'Slug proyek hanya boleh huruf kecil, angka, dan tanda hubung (mis. khatulistiwa-residence).');
    }
    const now = new Date().toISOString();
    const project: Project = {
      id: makeId('proj'),
      slug: requestedSlug || toSafeSlug(name, 'proyek'),
      name,
      tagline: String(body.tagline || 'Kawasan Hunian Modern'),
      description: String(body.description || 'Deskripsi proyek dapat dilengkapi melalui dashboard admin.'),
      address: String(body.address || 'Alamat proyek'),
      city: String(body.city || 'Pontianak'),
      latitude: Number(body.latitude || -0.0263),
      longitude: Number(body.longitude || 109.3425),
      accessDirections: String(body.accessDirections || 'Akses jalan utama.'),
      nearbyFacilities: Array.isArray(body.nearbyFacilities) ? body.nearbyFacilities : ['Fasilitas Umum Terdekat'],
      facilities: Array.isArray(body.facilities) ? body.facilities : ['One Gate System'],
      legalityNote: String(body.legalityNote || '[Perlu Diisi Admin]'),
      heroImage: '/src/assets/images/hero_residence_estate_1795026222003.jpg',
      galleryImages: ['/src/assets/images/hero_residence_estate_1795026222003.jpg'],
      status: 'AKTIF',
      createdAt: now,
      updatedAt: now,
    };
    await runSqlWrite(async (tx) => {
      await writeRow(tx, 'hck_projects', project);
      return { };
    });
    res.status(201).json({ project });
  }, 'Slug proyek sudah digunakan.'));

  // ---------------------------------------------------------------- Tipe rumah
  router.put('/admin/house-types/:id', ...admin, handle(async (req, res) => {
    const parsed = updateHouseTypeSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message || 'Data tipe rumah tidak valid.');
    // Hanya field yang benar-benar dikirim yang diperbarui (default schema tidak boleh menimpa data lama).
    const sentKeys = new Set(Object.keys(req.body ?? {}));
    const updates = Object.fromEntries(
      Object.entries(parsed.data).filter(([key, value]) => sentKeys.has(key) && value !== undefined)
    ) as Partial<typeof parsed.data>;

    const result = await runSqlWrite(async (tx) => {
      await lockKey(tx, 'hck_house_types:slug');
      const [houseType] = await selectRows(tx, 'hck_house_types', { where: 'id = $1', params: [req.params.id], forUpdate: true });
      if (!houseType) throw new HttpError(404, 'Tipe rumah tidak ditemukan.');
      if (updates.imageUrl && updates.imageUrl !== houseType.imageUrl && !isUploadedPublicImageUrl(updates.imageUrl)) {
        throw new HttpError(400, 'Gambar rumah harus diunggah melalui formulir unggah gambar.');
      }
      if (updates.projectId && (await selectRows(tx, 'hck_projects', { where: 'id = $1', params: [updates.projectId] })).length === 0) {
        throw new HttpError(400, 'Proyek tidak ditemukan.');
      }
      const updated: HouseType = { ...houseType, ...updates, updatedAt: new Date().toISOString() } as HouseType;
      if (updates.name) {
        const all = await selectRows(tx, 'hck_house_types');
        updated.slug = slugifyHouseType(updates.name, all, houseType.id);
      }
      await writeRow(tx, 'hck_house_types', updated);
      const audit = await insertAudit(tx, auditFor(req, {
        action: 'UPDATE_HOUSE_TYPE',
        entity: 'HouseType',
        entityId: houseType.id,
        beforeData: { name: houseType.name, price: houseType.price },
        afterData: { name: updated.name, price: updated.price },
      }));
      return { houseType: updated, audit };
    });
    res.json({ houseType: result.houseType });
  }));

  router.post('/admin/house-types', ...admin, handle(async (req, res) => {
    const parsed = houseTypeSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message || 'Data tipe rumah tidak valid.');
    if (parsed.data.imageUrl && !isUploadedPublicImageUrl(parsed.data.imageUrl)) {
      throw new HttpError(400, 'Gambar rumah harus diunggah melalui formulir unggah gambar.');
    }
    const result = await runSqlWrite(async (tx) => {
      await lockKey(tx, 'hck_house_types:slug');
      const projects = await selectRows(tx, 'hck_projects', { orderBy: 'created_at ASC' });
      const projectId = parsed.data.projectId || projects[0]?.id;
      if (!projectId || !projects.some((project) => project.id === projectId)) throw new HttpError(400, 'Proyek perumahan belum tersedia.');
      const now = new Date().toISOString();
      const houseType: HouseType = {
        id: makeId('ht'),
        projectId,
        name: parsed.data.name,
        slug: slugifyHouseType(parsed.data.name, await selectRows(tx, 'hck_house_types')),
        price: parsed.data.price,
        priceNote: parsed.data.price > 0 ? '' : 'Hubungi Marketing',
        location: parsed.data.location,
        typeLabel: parsed.data.typeLabel,
        installment10: parsed.data.installment10,
        installment15: parsed.data.installment15,
        installment20: parsed.data.installment20,
        landArea: parsed.data.landArea,
        buildingArea: parsed.data.buildingArea,
        bedrooms: parsed.data.bedrooms,
        bathrooms: parsed.data.bathrooms,
        carport: 1,
        floors: 1,
        specifications: parsed.data.specifications,
        floorPlanImage: '',
        imageUrl: parsed.data.imageUrl || '',
        description: parsed.data.description || '',
        createdAt: now,
        updatedAt: now,
      } as HouseType;
      await writeRow(tx, 'hck_house_types', houseType);
      const audit = await insertAudit(tx, auditFor(req, {
        action: 'CREATE_HOUSE_TYPE',
        entity: 'HouseType',
        entityId: houseType.id,
        afterData: { name: houseType.name, price: houseType.price, typeLabel: houseType.typeLabel },
      }));
      return { houseType, audit };
    });
    res.status(201).json({ houseType: result.houseType });
  }));

  // ---------------------------------------------------------------- Unit
  router.post('/admin/house-units', ...admin, handle(async (req, res) => {
    const { projectId, houseTypeId, blockCode, landArea, buildingArea, price, status, notes } = (req.body || {}) as Record<string, unknown>;
    if (typeof projectId !== 'string' || typeof houseTypeId !== 'string' || typeof blockCode !== 'string' || !blockCode.trim()) {
      throw new HttpError(400, 'Proyek, tipe rumah, dan kode blok wajib diisi.');
    }
    const land = parseOptionalNumber(landArea || undefined, 1, 100_000);
    const building = parseOptionalNumber(buildingArea || undefined, 1, 100_000);
    const unitPrice = parseOptionalNumber(price || undefined, 0, 1_000_000_000_000);
    if (land === null || building === null || unitPrice === null) {
      throw new HttpError(400, 'Luas tanah/bangunan dan harga unit harus berupa angka yang valid.');
    }
    if (status !== undefined && !UNIT_STATUSES.includes(status as UnitStatus)) throw new HttpError(400, 'Status unit tidak valid.');
    const normalizedBlock = blockCode.trim().slice(0, 40);

    const result = await runSqlWrite(async (tx) => {
      // Kode blok unik per proyek: serialisasi pembuatan unit per proyek.
      await lockKey(tx, `hck_house_units:${projectId}`);
      if ((await selectRows(tx, 'hck_house_types', { where: 'id = $1 AND project_id = $2', params: [houseTypeId, projectId] })).length === 0) {
        throw new HttpError(400, 'Proyek atau tipe rumah tidak ditemukan.');
      }
      if ((await selectRows(tx, 'hck_house_units', { where: 'project_id = $1 AND lower(block_code) = lower($2)', params: [projectId, normalizedBlock] })).length > 0) {
        throw new HttpError(409, 'Kode blok sudah terdaftar pada proyek ini.');
      }
      const now = new Date().toISOString();
      const unit: HouseUnit = {
        id: makeId('unit'),
        projectId,
        houseTypeId,
        blockCode: normalizedBlock,
        landArea: land ?? 72,
        buildingArea: building ?? 45,
        price: roundCurrency(unitPrice ?? 0),
        status: (status || 'TERSEDIA') as UnitStatus,
        notes: String(notes || '').slice(0, 500),
        createdAt: now,
        updatedAt: now,
      };
      await writeRow(tx, 'hck_house_units', unit);
      return { unit };
    });
    res.status(201).json({ unit: result.unit });
  }));

  router.put('/admin/house-units/:id', ...admin, handle(async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    if (body.status !== undefined && !UNIT_STATUSES.includes(body.status as UnitStatus)) throw new HttpError(400, 'Status unit tidak valid.');
    const nextPrice = parseOptionalNumber(body.price, 0, 1_000_000_000_000);
    if (nextPrice === null) throw new HttpError(400, 'Harga unit harus berupa angka 0 atau lebih.');

    const result = await runSqlWrite(async (tx) => {
      const [unit] = await selectRows(tx, 'hck_house_units', { where: 'id = $1', params: [req.params.id], forUpdate: true });
      if (!unit) throw new HttpError(404, 'Unit tidak ditemukan.');
      if (body.status === 'TERSEDIA' && unit.status !== 'TERSEDIA') {
        const activeSale = await selectRows(tx, 'hck_sales', { where: "house_unit_id = $1 AND status <> 'DIBATALKAN'", params: [unit.id], limit: 1 });
        const activeApplication = await selectRows(tx, 'hck_applications', {
          where: 'house_unit_id = $1 AND NOT (stage = ANY($2::text[]))',
          params: [unit.id, [...UNIT_RELEASING_STAGES]],
          limit: 1,
        });
        if (activeSale.length > 0 || activeApplication.length > 0) throw new HttpError(409, 'Unit masih terikat pengajuan aktif atau transaksi penjualan.');
      }
      const updated: HouseUnit = {
        ...unit,
        ...(body.status ? { status: body.status as UnitStatus } : {}),
        ...(nextPrice !== undefined ? { price: roundCurrency(nextPrice) } : {}),
        ...(body.notes !== undefined ? { notes: String(body.notes).slice(0, 500) } : {}),
        updatedAt: new Date().toISOString(),
      };
      await writeRow(tx, 'hck_house_units', updated);
      return { unit: updated };
    });
    res.json({ unit: result.unit });
  }));
}
