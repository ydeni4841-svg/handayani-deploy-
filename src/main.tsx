import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { initColorMode } from './lib/colorMode';
import { installSessionActivityTracking } from './lib/sessionActivity';

initColorMode();
installSessionActivityTracking();

createRoot(document.getElementById('root')!).render(<App />);
