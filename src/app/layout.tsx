import type { Metadata } from 'next';

import './globals.css';

export const metadata: Metadata = {
  title: 'TimberTrack Progress',
  description: 'Branches, pull requests and FR progress for the TimberTrack project.',
  // An internal team tool: keep it out of search engines.
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
