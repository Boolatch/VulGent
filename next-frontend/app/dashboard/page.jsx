import Workspace from "@/components/workspace";
import { challenges } from "@/lib/ctf/challenges";
import { automaticStatus } from "@/lib/ctf/automatic";
export const metadata = { title: "Workspace" };
export default async function Page({ searchParams }) {
  const { challenge } = await searchParams;
  return challenges.some(({ id }) => id === challenge)
    ? <Workspace key={challenge} initialSection="agent" ctfChallenge={challenge} automaticScoring={automaticStatus(challenge)} />
    : <Workspace />;
}
