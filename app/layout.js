import './globals.css';

export const metadata = {
  title: 'Fila de turnos',
  description: 'Marca tu turno y consulta la fila en tiempo real.'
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
