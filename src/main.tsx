import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import { installGlobalDiagnosticsHandlers } from './diagnostics/crashLogger';
import './index.css';

installGlobalDiagnosticsHandlers();

createRoot(document.getElementById('root')!).render(<App />);
