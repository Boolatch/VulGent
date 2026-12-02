export async function request(path, body, method = "POST", signal, extraHeaders = {}) {
  const multipart = body instanceof FormData;
  const response = await fetch("/api/vulgent/" + path, {
    method, signal,
    headers: { ...(body === undefined || multipart ? {} : { "Content-Type": "application/json" }), ...extraHeaders },
    body: body === undefined || multipart ? body : JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) {
    const detail = Array.isArray(result.detail)
      ? result.detail.map((issue) => issue.msg).join(" ")
      : result.detail;
    throw Object.assign(new Error(detail || "The request failed."), { status: response.status });
  }
  return result;
}

export const workspace = (operation, body = {}, signal) => request("workspace/" + operation, body, "POST", signal);
