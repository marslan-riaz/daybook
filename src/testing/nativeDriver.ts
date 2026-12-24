/**
 * Only in the isolated test build (mode `native-test`, scripts/cloud-test/native.mjs): macOS has no
 * WebDriver for app windows, so the page asks the test on this Mac for the next step and runs it.
 */
const base = import.meta.env.VITE_NATIVE_TEST_DRIVER as string;

(async () => {
  const page = crypto.randomUUID();
  for (;;) {
    try {
      const step = await fetch(`${base}/next?page=${page}`).then((r) => r.json());
      if (!step) continue;
      let reply: { id: number; value?: unknown; error?: string };
      try {
        reply = { id: step.id, value: await new Function(`return (async () => { ${step.code} })()`)() };
      } catch (error) {
        reply = { id: step.id, error: String(error) };
      }
      await fetch(`${base}/reply`, { method: 'POST', body: JSON.stringify(reply) });
    } catch {
      await new Promise((r) => setTimeout(r, 300));
    }
  }
})();

export {};
