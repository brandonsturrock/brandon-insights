import { app } from "./App";
import { readEmbedded } from "./data";
import { h, start } from "./dom";
import { installTooltip } from "./ui";
import "./styles.css";

const root = document.getElementById("root") ?? document.body;
try {
  installTooltip();
  start(root, app(readEmbedded()));
} catch (e) {
  root.replaceChildren(h("p", { class: "page warn" }, e instanceof Error ? e.message : String(e)));
}
