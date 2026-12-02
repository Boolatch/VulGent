"use client";

import { useEffect, useState } from "react";

export function Notice({ error, children }) {
  if (!error && !children) return null;
  return <p className={error ? "notice error" : "notice"} role={error ? "alert" : "status"}>{error || children}</p>;
}

export function useLoad(loader, dependencies) {
  const [state, setState] = useState({ data: null, error: "" });
  useEffect(() => {
    const controller = new AbortController();
    setState({ data: null, error: "" });
    loader(controller.signal).then(
      (data) => { if (!controller.signal.aborted) setState({ data, error: "" }); },
      (error) => { if (!controller.signal.aborted) setState({ data: null, error: error.message }); },
    );
    return () => controller.abort();
  }, dependencies);
  return state;
}

