import { createRoot } from 'react-dom/client';
import { exposeSharedModules } from '@gallery/extension-host';
import { App } from './App';

exposeSharedModules();

createRoot(document.getElementById('root')!).render(<App />);
