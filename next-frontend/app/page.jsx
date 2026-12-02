import Link from "next/link";
import { BookOpen, Files, Landmark, LockKeyhole, Paperclip, Send, Shell } from "lucide-react";

const features = [
  { title: "Company records", detail: "Keep transactions, receipts and statements together in Chart of Accounts.", Icon: Landmark },
  { title: "Files and memos", detail: "Share policies, agreements and correspondence with the right people.", Icon: Files },
  { title: "AI with citations", detail: "Ask follow-up questions about company data and see the sources behind each answer.", Icon: BookOpen },
];

function Brand() {
  return <Link className="brand" href="/" aria-label="VulGent home"><Shell size={23} strokeWidth={1.65} /> VulGent</Link>;
}

export default function Home() {
  return <main className="landing">
    <header className="site-header size">
      <Brand />
      <nav aria-label="Site navigation"><a href="#workspace">Workspace</a><a href="#assistant">Assistant</a><Link href="/ctf">CTF</Link></nav>
      <div className="header-actions"><Link href="/login">Sign in</Link><Link className="button copper compact" href="/register">Create account</Link></div>
    </header>
    <section className="hero" aria-labelledby="hero-heading">
      <div className="horizon" aria-hidden="true"><div className="horizon-light"/><div className="horizon-disc"/></div>
      <div className="hero-content">
        <h1 id="hero-heading">Know what your<br/>company <em>knows.</em></h1>
        <p>One workspace for your transactions, documents and company knowledge. Ask a question and see where the answer came from.</p>
        <div className="hero-actions"><Link href="/dashboard" className="button ivory">Open workspace</Link><a className="button quiet" href="#assistant">See how it works</a></div>
      </div>
    </section>
    <section id="workspace" className="feature-grid size" aria-label="Workspace features">
      {features.map(({ title, detail, Icon }) => <article key={title}><Icon size={21} strokeWidth={1.6}/><h2>{title}</h2><p>{detail}</p></article>)}
    </section>
    <section id="assistant" className="showcase size">
      <div className="showcase-copy"><h2>From a question to <em>the source.</em></h2><p>Look up a policy, check a record, or draft an action. VulGent uses the records available to your role and lets you review changes before saving.</p><Link className="button copper" href="/dashboard">Try the workspace</Link></div>
      <div className="demo" aria-label="Illustrative assistant conversation">
        <div className="demo-top"><span><Shell size={17}/> Agentic AI</span><span>Example</span></div>
        <p className="demo-question">What does our vendor policy require before onboarding?</p>
        <p className="demo-answer">Review the vendor agreement and confirm the payment terms before onboarding.</p>
        <div className="demo-source"><Paperclip size={15}/> Vendor onboarding policy</div>
        <div className="demo-input"><span>Ask a follow-up</span><Send size={16}/></div>
      </div>
    </section>
    <footer className="site-footer size"><Brand/><span><LockKeyhole size={14}/> Role-based workspace access</span><Link href="/ctf">CTF challenges</Link></footer>
  </main>;
}
