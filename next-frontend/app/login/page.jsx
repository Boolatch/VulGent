import Auth from "@/components/auth";
export const metadata = { title: "Sign in" };

export default function Page() {
  const email = process.env.VULGENT_DEMO_OWNER_EMAIL;
  const password = process.env.VULGENT_DEMO_OWNER_PASSWORD;
  const demoOwner = process.env.NODE_ENV === "development" && email && password
    ? { email, password }
    : undefined;
  return <Auth demoOwner={demoOwner} />;
}
