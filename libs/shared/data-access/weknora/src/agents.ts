import { listModels } from './documents';
import { request } from './http';
import { weknoraAuth$ } from './state';
import type { WkAgent, WkDataResponse, WkListResponse, WkModel } from './types';

export async function listAgents(): Promise<Array<WkAgent>> {
  const response = await request<WkListResponse<WkAgent>>('/agents');

  return response.data ?? [];
}

export async function getAgent(id: string): Promise<WkAgent> {
  const response = await request<WkDataResponse<WkAgent>>(`/agents/${id}`);

  return response.data;
}

export async function patchAgent(id: string, input: { model_id?: string; rerank_model_id?: string }): Promise<WkAgent> {
  const response = await request<WkDataResponse<WkAgent>>(`/agents/${id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });

  return response.data;
}

const pickPlatformModel = (models: Array<WkModel>, type: string): WkModel | undefined => {
  const candidates = models.filter((model) => model.type === type);

  return (
    candidates.find((model) => model.is_builtin && model.is_default) ??
    candidates.find((model) => model.is_builtin) ??
    candidates.find((model) => model.is_default) ??
    candidates[0]
  );
};

let ensuredAccount = '';
let ensurePromise: Promise<void> | null = null;

/**
 * Binds the built-in smart-reasoning agent to the platform's built-in chat and
 * rerank models. The app does this automatically so a newly registered tenant
 * never has to configure models; the PATCH is a no-op once the IDs match.
 */
export function ensurePlatformAgentModels(): Promise<void> {
  const { user, tenant } = weknoraAuth$.peek();

  if (!user || !tenant) {
    return Promise.resolve();
  }

  const account = `${tenant.id}:${user.id}`;

  if (ensurePromise && ensuredAccount === account) {
    return ensurePromise;
  }

  ensuredAccount = account;
  ensurePromise = (async () => {
    const [agents, models] = await Promise.all([listAgents(), listModels()]);
    const chatModel = pickPlatformModel(models, 'KnowledgeQA');
    const rerankModel = pickPlatformModel(models, 'Rerank');

    if (!chatModel || !rerankModel) {
      throw new Error('平台模型未配置，请联系管理员');
    }

    // Bind every user-selectable built-in agent, not only the default one:
    // the app exposes Wiki/Data Analysis agents too, and they must not fail
    // with an unconfigured model when one of them is selected.
    const builtins = agents.filter((agent) => agent.is_builtin && agent.id !== 'builtin-quick-answer');

    for (const agent of builtins) {
      if (agent.config.model_id === chatModel.id && agent.config.rerank_model_id === rerankModel.id) {
        continue;
      }

      await patchAgent(agent.id, {
        model_id: chatModel.id,
        rerank_model_id: rerankModel.id,
      });
    }
  })().catch((error) => {
    if (ensuredAccount === account) {
      ensuredAccount = '';
      ensurePromise = null;
    }

    throw error;
  });

  return ensurePromise;
}
