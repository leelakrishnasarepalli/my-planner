import { app } from "electron";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { AppSettings, SettingsInput } from "../shared/types.js";

const serviceName = "TicketDashboardDesktop";
const passwordAccountName = "dashboard-password";
const openAiAccountName = "openai-api-key";

const defaultSettings: AppSettings = {
  loginUrl: "",
  ticketsUrl: "",
  username: "",
  openAiModel: "gpt-5-mini",
  selectorOverrides: {}
};

async function keytar() {
  return import("keytar");
}

function settingsPath() {
  return join(app.getPath("userData"), "settings.json");
}

export async function getSettings(): Promise<SettingsInput> {
  let settings = defaultSettings;

  try {
    const raw = await readFile(settingsPath(), "utf8");
    settings = { ...defaultSettings, ...JSON.parse(raw) };
  } catch {
    settings = defaultSettings;
  }

  let password = "";
  let openAiApiKey = "";
  try {
    const keychain = await keytar();
    password = (await keychain.getPassword(serviceName, passwordAccountName)) || "";
    openAiApiKey = (await keychain.getPassword(serviceName, openAiAccountName)) || "";
  } catch {
    password = "";
    openAiApiKey = "";
  }

  return { ...settings, password, openAiApiKey };
}

export async function saveSettings(input: SettingsInput): Promise<AppSettings> {
  const settings: AppSettings = {
    loginUrl: input.loginUrl.trim(),
    ticketsUrl: input.ticketsUrl.trim(),
    username: input.username.trim(),
    openAiModel: input.openAiModel?.trim() || "gpt-5-mini",
    selectorOverrides: {
      username: input.selectorOverrides.username?.trim() || undefined,
      password: input.selectorOverrides.password?.trim() || undefined,
      submit: input.selectorOverrides.submit?.trim() || undefined
    }
  };

  await mkdir(dirname(settingsPath()), { recursive: true });
  await writeFile(settingsPath(), JSON.stringify(settings, null, 2), "utf8");

  if (typeof input.password === "string") {
    const keychain = await keytar();
    if (input.password) {
      await keychain.setPassword(serviceName, passwordAccountName, input.password);
    } else {
      await keychain.deletePassword(serviceName, passwordAccountName);
    }
  }

  if (typeof input.openAiApiKey === "string") {
    const keychain = await keytar();
    if (input.openAiApiKey) {
      await keychain.setPassword(serviceName, openAiAccountName, input.openAiApiKey.trim());
    } else {
      await keychain.deletePassword(serviceName, openAiAccountName);
    }
  }

  return settings;
}
