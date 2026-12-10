import './globals.css';

export const metadata = {
  applicationName: 'Fiscall',
  title: 'Fiscall',
  description: 'Organiza y consulta turnos por grupo en tiempo real.',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'Fiscall'
  },
  manifest: '/manifest.webmanifest',
  icons: {
    icon: '/fiscall-192.png',
    apple: '/fiscall-192.png'
  }
};

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#146b52'
};

export default function RootLayout({ children }) {
  return (
    <html lang="es">
      <body>{children}</body>
    </html>
  );
}
