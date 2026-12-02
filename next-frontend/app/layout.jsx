import "@fontsource-variable/instrument-sans";
import "@fontsource/instrument-serif/400.css";
import "@fontsource/instrument-serif/400-italic.css";
import "./globals.css";

export const metadata = {
  title: { default: "VulGent", template: "%s | VulGent" },
  description: "A company workspace for documents, transactions, and a source-grounded AI assistant.",
};

export default function RootLayout({ children }) {
  return <html lang="en"><body>{children}</body></html>;
}
