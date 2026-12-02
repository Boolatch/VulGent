import CtfBoard from "@/components/ctf-board";
import Link from "next/link";
import { Shell } from "lucide-react";
import "./ctf.css";

export const metadata = { title: "Capture the flag", description: "Submit flags found in the VulGent workspace." };

export default function CtfPage() {
  return <main className="ctf-page">
    <header className="ctf-header size">
      <Link className="brand" href="/"><Shell size={23} strokeWidth={1.65}/> VulGent</Link>
      <Link className="button quiet compact" href="/dashboard">Open workspace</Link>
    </header>
    <CtfBoard />
  </main>;
}
