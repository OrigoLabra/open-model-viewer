/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The top bar: open, fit, the file; theme, the large-model settings and About in the settings menu; the FI | EN switch;
// the source code link.
import { Check, FilePlus, FolderOpen, Maximize, Settings, X } from "lucide-react";
import { inDesktop } from "../desktop.ts";
import { formatNumber, setLang, useT } from "../i18n/index.ts";
import { session } from "../session.ts";
import { setUi, type Theme, useUi } from "../store.ts";
import { pickFile } from "./files.ts";
import { Menu, useMenu } from "./Menu.tsx";

export const REPO = "https://github.com/OrigoLabra/open-model-viewer";
export const ORG = "https://github.com/OrigoLabra";
export const AUTHOR = "https://www.linkedin.com/in/kerkko-niemi-21a28ba0/";

/** GitHub's mark (lucide has no brand icons). */
function GitHubMark() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="currentColor">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}

const LANG_NAMES: Record<string, string> = { en: "English", fi: "Suomi" };

export function TopBar() {
  const { t } = useT();
  const model = useUi((s) => s.model);
  return (
    <header className="topbar">
      <span className="brand">
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
          <path
            d="M12 2.5 20.5 7v10L12 21.5 3.5 17V7z"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          <path
            d="M3.5 7 12 11.5 20.5 7M12 11.5v10"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
        </svg>
        <span>Open Model Viewer</span>
      </span>
      <a className="byline hide-narrow" href={ORG} target="_blank" rel="noopener noreferrer" data-testid="byline">
        {t("about.by")}
      </a>
      <button
        type="button"
        className="btn btn-primary btn-sm"
        onClick={() => pickFile()}
        title={t("top.openHint")}
        data-testid="open"
      >
        <FolderOpen size={15} />
        {t("top.open")}
      </button>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        onClick={() => session.fit()}
        disabled={!model}
        title={t("top.fitHint")}
      >
        <Maximize size={15} />
        <span className="lbl">{t("top.fit")}</span>
      </button>
      {model && (
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => pickFile(true)}
          title={t("top.addHint")}
          data-testid="add"
        >
          <FilePlus size={15} />
          <span className="lbl">{t("top.add")}</span>
        </button>
      )}
      <ModelList />
      <span className="grow" />
      <SettingsMenu />
      <LangSwitch />
      <a
        className="btn btn-ghost btn-icon btn-sm"
        href={REPO}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={t("top.github")}
        title={t("top.github")}
      >
        <GitHubMark />
      </a>
    </header>
  );
}

/** FI | EN: one click switches the whole app (in the desktop app its menus and dialogs too); the choice is remembered.
 *  Until the user picks one, the browser's (or the operating system's) language decides. */
function LangSwitch() {
  const { lang } = useT();
  return (
    <fieldset className="lang-switch" aria-label="Kieli / Language" data-testid="lang-switch">
      {(["fi", "en"] as const).map((l) => (
        <button
          key={l}
          type="button"
          lang={l}
          aria-pressed={l === lang}
          className={l === lang ? "on" : undefined}
          title={LANG_NAMES[l]}
          onClick={() => setLang(l)}
          data-testid={`lang-${l}`}
        >
          {l.toUpperCase()}
        </button>
      ))}
    </fieldset>
  );
}

/** The open models, each with its size and a button that closes it. */
function ModelList() {
  const { t } = useT();
  const models = useUi((s) => s.models);
  const schema = useUi((s) => s.model?.schema);
  if (!models.length)
    return (
      <span className="fileinfo" data-testid="fileinfo">
        {t("top.noModel")}
      </span>
    );
  const mb = (b: number) => formatNumber(b / 1e6, { maximumFractionDigits: 1 });
  return (
    <ul className="fileinfo models" data-testid="fileinfo" title={schema}>
      {models.map((m) => (
        <li key={m.slot} className="model-chip" data-testid="model-chip">
          <span className="nm" title={m.name}>
            {m.name}
          </span>
          <span className="muted">{mb(m.size)} MB</span>
          <button
            type="button"
            className="btn btn-ghost btn-icon btn-xs"
            aria-label={t("top.close", { name: m.name })}
            title={t("top.close", { name: m.name })}
            onClick={() => session.closeModel(m.slot)}
            data-testid="model-close"
          >
            <X size={13} />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** A whole number of megabytes (1 or more) typed in a menu: stored as typed once valid. */
function MbInput({
  value,
  set,
  label,
  testid,
}: {
  value: number;
  set: (n: number) => void;
  label: string;
  testid: string;
}) {
  const { t } = useT();
  return (
    <span className="mb-input">
      <input
        type="number"
        min={1}
        step={1}
        inputMode="numeric"
        defaultValue={value}
        aria-label={label}
        data-testid={testid}
        onChange={(e) => {
          const n = Math.round(Number(e.currentTarget.value));
          if (Number.isFinite(n) && n >= 1) set(n);
        }}
        onBlur={(e) => {
          e.currentTarget.value = String(value); // an invalid entry shows the stored value again
        }}
      />
      {t("top.mb")}
    </span>
  );
}

/** When the user is warned before opening (all engines) and, in the desktop app, which models go native. */
function LargeModelSettings() {
  const { t } = useT();
  const noticeMB = useUi((s) => s.noticeMB);
  const native = useUi((s) => s.native);
  const nativeMB = useUi((s) => s.nativeMB);
  return (
    <>
      <div className="menu-group">{t("top.large")}</div>
      <div className="option setting">
        <span className="check-ic" />
        {t("top.noticeAbove")}
        <MbInput value={noticeMB} set={(n) => setUi({ noticeMB: n })} label={t("top.noticeAbove")} testid="notice-mb" />
      </div>
      {inDesktop() && (
        <label className="option setting">
          <span className="check-ic">
            <input
              type="checkbox"
              checked={native}
              onChange={(e) => setUi({ native: e.currentTarget.checked })}
              data-testid="native-on"
            />
          </span>
          {t("top.nativeFrom")}
          <MbInput
            value={nativeMB}
            set={(n) => setUi({ nativeMB: n })}
            label={t("top.nativeFrom")}
            testid="native-mb"
          />
        </label>
      )}
    </>
  );
}

function SettingsMenu() {
  const { t } = useT();
  const theme = useUi((s) => s.theme);
  const menu = useMenu();
  const radio = (on: boolean, label: string, act: () => void, testid?: string) => (
    <button type="button" role="menuitemradio" aria-checked={on} className="option" onClick={act} data-testid={testid}>
      <span className="check-ic">{on && <Check size={14} />}</span>
      {label}
    </button>
  );
  const themes: Theme[] = ["light", "dark"];
  return (
    <>
      <button
        type="button"
        className="btn btn-ghost btn-icon btn-sm"
        aria-label={t("top.settings")}
        title={t("top.settings")}
        aria-haspopup="menu"
        aria-expanded={menu.open}
        onClick={menu.toggle}
        data-testid="settings"
      >
        <Settings size={16} />
      </button>
      {menu.anchor && (
        <Menu anchor={menu.anchor} onClose={menu.close} label={t("top.settings")} align="end">
          <div className="menu-group">{t("top.theme")}</div>
          {themes.map((th) => radio(th === theme, t(`top.${th}`), () => setUi({ theme: th }), `theme-${th}`))}
          <LargeModelSettings />
          <div className="menu-sep" />
          <button
            type="button"
            role="menuitem"
            className="option"
            onClick={() => {
              menu.close();
              setUi({ about: true });
            }}
            data-testid="about-open"
          >
            <span className="check-ic" />
            {t("top.about")}
          </button>
        </Menu>
      )}
    </>
  );
}
