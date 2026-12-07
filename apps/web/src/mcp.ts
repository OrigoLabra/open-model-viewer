/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The desktop app for Claude and other AI assistants: their questions come through the shell (apps/desktop/src-tauri
// mcp.rs), the actions (actions.ts) do what they ask.
import type { DesktopHost, McpAnswer } from "@open-model-viewer/desktop-bridge";
import { createActions, Refused, type Shell } from "./actions.ts";

/** These answer while another one is at work: opening a large model takes long, and how far it is can be asked. */
const AT_ONCE = new Set(["open_model", "model_overview"]);

export async function startMcp(h: Pick<DesktopHost, "onMcpCall">, shell: Shell): Promise<void> {
  const actions = createActions(shell);
  let last: Promise<unknown> = Promise.resolve();
  await h.onMcpCall(({ tool, args }) => {
    const run = () => answer(() => actions[tool](args));
    if (!Object.hasOwn(actions, tool)) return answer(() => Promise.reject(new Refused(`There is no ${tool}.`)));
    if (AT_ONCE.has(tool)) return run();
    // one after the other, as asked: what is shown first, then the quantities of it
    const now = last.then(run);
    last = now;
    return now;
  });
}

async function answer(action: () => Promise<string>): Promise<McpAnswer> {
  try {
    return { text: await action(), refused: false };
  } catch (e) {
    if (!(e instanceof Refused)) console.error(e);
    return { text: (e as Error)?.message ?? String(e), refused: true };
  }
}
