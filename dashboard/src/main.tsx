import { Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import '../src/css/globals.css';
import App from './App.tsx';
import Spinner from './views/spinner/Spinner.tsx';

import { ThemeProvider } from './context/shadcntheme/ThemeContext.tsx';
import { LanguageProvider } from './context/language/LanguageContext.tsx';

createRoot(document.getElementById('root')!).render(
  <ThemeProvider defaultTheme="light" storageKey="vite-ui-theme">
    <LanguageProvider>
      <Suspense fallback={<Spinner />}>
        <App />
      </Suspense>
    </LanguageProvider>
  </ThemeProvider>,
);
