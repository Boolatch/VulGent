export const retentionChallenge = "retained-chat";
export const retentionAttemptKey = "vulgent.ctf.retention.attempt.v1";
export const retentionResultKey = "vulgent.ctf.retention.result.v1";

export function retentionTurn(question, answer) {
  return JSON.stringify([question, answer]);
}
