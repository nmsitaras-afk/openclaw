import type { OpenClawConfig } from "../config/config.js";
import { getOrLoadBootstrapFiles } from "./bootstrap-cache.js";
import { applyBootstrapHookOverrides } from "./bootstrap-hooks.js";
import type { EmbeddedContextFile } from "./pi-embedded-helpers.js";
import {
  buildBootstrapContextFiles,
  resolveBootstrapMaxChars,
  resolveBootstrapTotalMaxChars,
} from "./pi-embedded-helpers.js";
import {
  filterBootstrapFilesForSession,
  loadWorkspaceBootstrapFiles,
  type WorkspaceBootstrapFile,
} from "./workspace.js";

/**
 * Resolve channel-scoped bootstrapFiles from config using the session key.
 * Supports Discord channel keys like "discord:channel:CHANNEL_ID" or
 * "agent:AGENT:discord:channel:CHANNEL_ID".
 */
function resolveChannelBootstrapFiles(
  config: OpenClawConfig | undefined,
  sessionKey: string | undefined,
): string[] | undefined {
  if (!config || !sessionKey) return undefined;
  const lower = sessionKey.toLowerCase();

  // Extract channel ID from Discord session keys
  // Format: agent:main:discord:channel:CHANNEL_ID or discord:channel:CHANNEL_ID
  const discordChannelMatch = lower.match(/discord:channel:(\d+)/);
  if (discordChannelMatch) {
    const channelId = discordChannelMatch[1];
    const guilds = (config.channels as Record<string, unknown> | undefined)?.discord as
      | Record<string, unknown>
      | undefined;
    const guildEntries = (guilds as { guilds?: Record<string, { channels?: Record<string, { bootstrapFiles?: string[] }> }> })?.guilds;
    if (guildEntries) {
      for (const guild of Object.values(guildEntries)) {
        const channelConfig = guild?.channels?.[channelId!];
        if (channelConfig?.bootstrapFiles) {
          return channelConfig.bootstrapFiles;
        }
      }
    }
  }

  // Extract group ID from Telegram session keys
  // Format: agent:main:telegram:group:GROUP_ID
  const telegramGroupMatch = lower.match(/telegram:group:(-?\d+)/);
  if (telegramGroupMatch) {
    const groupId = telegramGroupMatch[1];
    const telegram = (config.channels as Record<string, unknown> | undefined)?.telegram as
      | Record<string, unknown>
      | undefined;
    const groups = (telegram as { groups?: Record<string, { bootstrapFiles?: string[] }> })?.groups;
    if (groups && groupId) {
      const groupConfig = groups[groupId];
      if (groupConfig?.bootstrapFiles) {
        return groupConfig.bootstrapFiles;
      }
    }
  }

  return undefined;
}

export function makeBootstrapWarn(params: {
  sessionLabel: string;
  warn?: (message: string) => void;
}): ((message: string) => void) | undefined {
  if (!params.warn) {
    return undefined;
  }
  return (message: string) => params.warn?.(`${message} (sessionKey=${params.sessionLabel})`);
}

function sanitizeBootstrapFiles(
  files: WorkspaceBootstrapFile[],
  warn?: (message: string) => void,
): WorkspaceBootstrapFile[] {
  const sanitized: WorkspaceBootstrapFile[] = [];
  for (const file of files) {
    const pathValue = typeof file.path === "string" ? file.path.trim() : "";
    if (!pathValue) {
      warn?.(
        `skipping bootstrap file "${file.name}" — missing or invalid "path" field (hook may have used "filePath" instead)`,
      );
      continue;
    }
    sanitized.push({ ...file, path: pathValue });
  }
  return sanitized;
}

export async function resolveBootstrapFilesForRun(params: {
  workspaceDir: string;
  config?: OpenClawConfig;
  sessionKey?: string;
  sessionId?: string;
  agentId?: string;
  warn?: (message: string) => void;
}): Promise<WorkspaceBootstrapFile[]> {
  const sessionKey = params.sessionKey ?? params.sessionId;
  const rawFiles = params.sessionKey
    ? await getOrLoadBootstrapFiles({
        workspaceDir: params.workspaceDir,
        sessionKey: params.sessionKey,
      })
    : await loadWorkspaceBootstrapFiles(params.workspaceDir);
  const channelBootstrapFiles = resolveChannelBootstrapFiles(params.config, sessionKey);
  const bootstrapFiles = filterBootstrapFilesForSession(rawFiles, sessionKey, channelBootstrapFiles);

  const updated = await applyBootstrapHookOverrides({
    files: bootstrapFiles,
    workspaceDir: params.workspaceDir,
    config: params.config,
    sessionKey: params.sessionKey,
    sessionId: params.sessionId,
    agentId: params.agentId,
  });
  return sanitizeBootstrapFiles(updated, params.warn);
}

export async function resolveBootstrapContextForRun(params: {
  workspaceDir: string;
  config?: OpenClawConfig;
  sessionKey?: string;
  sessionId?: string;
  agentId?: string;
  warn?: (message: string) => void;
}): Promise<{
  bootstrapFiles: WorkspaceBootstrapFile[];
  contextFiles: EmbeddedContextFile[];
}> {
  const bootstrapFiles = await resolveBootstrapFilesForRun(params);
  const contextFiles = buildBootstrapContextFiles(bootstrapFiles, {
    maxChars: resolveBootstrapMaxChars(params.config),
    totalMaxChars: resolveBootstrapTotalMaxChars(params.config),
    warn: params.warn,
  });
  return { bootstrapFiles, contextFiles };
}
