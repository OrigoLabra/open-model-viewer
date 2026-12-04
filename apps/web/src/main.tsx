/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import "@fontsource-variable/inter";
import "@open-model-viewer/theme/theme.css";
import "./styles/app.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./components/App.tsx";

const start = () =>
  createRoot(document.getElementById("root") as HTMLElement).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );

// ?omvBench: the 3D view's benchmark (bench.ts), set up before the view is made; never loaded otherwise
const bench = new URLSearchParams(location.search).get("omvBench");
if (bench == null) start();
else
  void import("./bench.ts")
    .then((b) => b.install(bench))
    .catch((e) => console.error(e))
    .finally(start);
