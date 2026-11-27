import type { AppConfig, GatewayProviderConfig, ProviderModelMetadata } from "@ccr/core/contracts/app";
import {
  buildCodexModelCatalog,
  type CodexModelCatalog,
  type CodexModelCatalogOptions
} from "@ccr/core/agents/codex/model-catalog";
import {
  findModelCatalogEntry,
  type ModelCatalogEntry,
  modelCatalogMaxInputTokens,
  modelCatalogMaxOutputTokens
} from "@ccr/core/gateway/model-catalog";
import { modelRegistryForConfig } from "@ccr/core/routing/model-registry";
import { resolveUsageModelAttribution } from "@ccr/core/usage/model-attribution";

type ZcodeModelCatalogConfig = Partial<Pick<
  AppConfig,
  "Providers" | "Router" | "virtualModelProfiles"
>>;

type ZcodeModelResolutionConfig = Pick<
  AppConfig,
  "Providers" | "virtualModelProfiles"
>;

type ZcodeResolvedModel = {
  catalogEntry?: ModelCatalogEntry;
  providerMetadata?: ProviderModelMetadata;
};

export function buildZcodeModelCatalog(
  config?: ZcodeModelCatalogConfig,
  selectedModel?: string,
  options: CodexModelCatalogOptions = {}
): CodexModelCatalog {
  const catalog = buildCodexModelCatalog(config, selectedModel, options);
  const resolutionConfig = zcodeResolutionConfig(config);
  return {
    models: catalog.models.map((item) => {
      const contextWindow = Math.max(
        item.context_window,
        modelCatalogMaxInputTokens(resolveZcodeModel(resolutionConfig, item.slug).catalogEntry)
      );
      return {
        ...item,
        context_window: contextWindow,
        max_context_window: Math.max(item.max_context_window, contextWindow)
      };
    })
  };
}

// Returns the known output limit per model; models without one are omitted so
// callers can apply their own default.
export function zcodeModelMaxOutputTokens(
  config: ZcodeModelCatalogConfig | undefined,
  models: string[]
): Record<string, number> {
  const resolutionConfig = zcodeResolutionConfig(config);
  const limits: Record<string, number> = {};
  for (const model of models) {
    const resolved = resolveZcodeModel(resolutionConfig, model);
    const maxOutputTokens = positiveNumber(resolved.providerMetadata?.maxOutputTokens)
      ?? positiveNumber(modelCatalogMaxOutputTokens(resolved.catalogEntry));
    if (maxOutputTokens) {
      limits[model] = maxOutputTokens;
    }
  }
  return limits;
}

function zcodeResolutionConfig(
  config: ZcodeModelCatalogConfig | undefined
): ZcodeModelResolutionConfig | undefined {
  return config
    ? {
        Providers: config.Providers ?? [],
        virtualModelProfiles: config.virtualModelProfiles ?? []
      }
    : undefined;
}

function resolveZcodeModel(
  config: ZcodeModelResolutionConfig | undefined,
  model: string
): ZcodeResolvedModel {
  if (!config) {
    return { catalogEntry: findModelCatalogEntry(model) };
  }

  const registry = modelRegistryForConfig(config);
  const attribution = resolveUsageModelAttribution(config, model);
  const physicalModel = attribution.model?.trim();
  const physicalProvider = registry.findProvider(attribution.provider);
  if (physicalProvider && physicalModel) {
    return {
      catalogEntry: findModelCatalogEntry(`${physicalProvider.name}/${physicalModel}`),
      providerMetadata: providerModelMetadataFor(physicalProvider, physicalModel)
    };
  }

  // Request-routed virtual models do not have one physical model until the
  // request is evaluated, so retain the context already produced by Codex and
  // leave the output limit to the caller's default.
  if (registry.resolve(model)?.kind === "gateway") {
    return {};
  }

  return { catalogEntry: findModelCatalogEntry(physicalModel || model) };
}

function providerModelMetadataFor(provider: GatewayProviderConfig, model: string): ProviderModelMetadata | undefined {
  const metadata = provider.modelMetadata ?? {};
  const direct = metadata[model];
  if (direct) {
    return direct;
  }
  const normalized = model.trim().toLowerCase();
  const match = Object.entries(metadata).find(([candidate]) => candidate.trim().toLowerCase() === normalized);
  return match?.[1];
}

function positiveNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

export function zcodeModelCatalogJson(
  config?: ZcodeModelCatalogConfig,
  selectedModel?: string,
  options: CodexModelCatalogOptions = {}
): string {
  return `${JSON.stringify(buildZcodeModelCatalog(config, selectedModel, options), null, 2)}\n`;
}
