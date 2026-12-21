import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AnthropicClient,
  GeminiClient,
  GroqClient,
  LiteLLMClient,
  LMStudioClient,
  OllamaClient,
  OpenAIClient,
  VLLMClient,
  getAllProviderEnvStatuses,
  validateUpstreamUrl,
} from '../../server/providerClients';
import App from '../App';

describe('Server Provider Clients & .env Status Markers', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it('instantiates dedicated clients for all providers and reports .env metadata without leaking secrets', () => {
    process.env.LITELLM_API_KEY = 'sk-litellm-super-secret';
    process.env.LITELLM_BASE_URL = 'http://litellm.internal:4000';
    process.env.OLLAMA_BASE_URL = 'http://localhost:11434';
    process.env.LMSTUDIO_BASE_URL = 'http://localhost:1234';
    process.env.GROQ_API_KEY = 'gsk-groq-secret';
    process.env.OPENAI_API_KEY = 'sk-openai-secret';
    process.env.ANTHROPIC_API_KEY = 'sk-ant-secret';
    process.env.VLLM_BASE_URL = 'http://localhost:8000';
    process.env.GEMINI_API_KEY = 'AIza-secret-test';

    const statuses = getAllProviderEnvStatuses();
    const byKind = Object.fromEntries(statuses.map((s) => [s.kind, s]));

    expect(byKind['gemini-builtin'].clientClass).toBe('GeminiClient');
    expect(byKind['litellm'].clientClass).toBe('LiteLLMClient');
    expect(byKind['lmstudio'].clientClass).toBe('LMStudioClient');
    expect(byKind['ollama'].clientClass).toBe('OllamaClient');
    expect(byKind['groq'].clientClass).toBe('GroqClient');
    expect(byKind['openai'].clientClass).toBe('OpenAIClient');
    expect(byKind['anthropic'].clientClass).toBe('AnthropicClient');
    expect(byKind['vllm'].clientClass).toBe('VLLMClient');
    expect(byKind['custom'].clientClass).toBe('CustomProviderClient');

    expect(byKind['litellm'].configured).toBe(true);
    expect(byKind['litellm'].apiKeyConfigured).toBe(true);
    expect(byKind['litellm'].baseUrl).toBe('http://litellm.internal:4000/v1');
    expect(byKind['litellm'].baseUrlSource).toBe('env');
    expect(byKind['ollama'].configured).toBe(true);
    expect(byKind['ollama'].baseUrl).toBe('http://localhost:11434/v1');
    expect(byKind['lmstudio'].configured).toBe(true);

    // Ensure no secret value ever appears in serialized metadata
    const serialized = JSON.stringify(statuses);
    expect(serialized).not.toContain('sk-litellm-super-secret');
    expect(serialized).not.toContain('gsk-groq-secret');
    expect(serialized).not.toContain('sk-openai-secret');
    expect(serialized).not.toContain('sk-ant-secret');
    expect(serialized).not.toContain('AIza-secret-test');

    // Direct class instantiation sanity check
    expect(new GeminiClient().getStatus().configured).toBe(true);
    expect(new LiteLLMClient().getStatus().configured).toBe(true);
    expect(new LMStudioClient().getStatus().configured).toBe(true);
    expect(new OllamaClient().getStatus().configured).toBe(true);
    expect(new GroqClient().getStatus().configured).toBe(true);
    expect(new OpenAIClient().getStatus().configured).toBe(true);
    expect(new AnthropicClient().getStatus().configured).toBe(true);
    expect(new VLLMClient().getStatus().configured).toBe(true);
  });

  it('validates upstream URLs and blocks unsafe schemes and metadata hosts', () => {
    expect(validateUpstreamUrl('http://localhost:11434/v1').ok).toBe(true);
    expect(validateUpstreamUrl('https://api.openai.com/v1').ok).toBe(true);
    expect(validateUpstreamUrl('file:///etc/passwd').ok).toBe(false);
    expect(validateUpstreamUrl('javascript:alert(1)').ok).toBe(false);
    expect(validateUpstreamUrl('http://169.254.169.254/latest/meta-data/').ok).toBe(false);
    expect(validateUpstreamUrl('http://metadata.google.internal/computeMetadata/v1/').ok).toBe(false);
  });

  it('falls back to Ollama native /api/tags when /v1/models fails', async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (String(url).endsWith('/v1/models')) {
        return new Response('not found', { status: 404 });
      }
      if (String(url).endsWith('/api/tags')) {
        return new Response(JSON.stringify({ models: [{ name: 'llama3.2:latest' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('error', { status: 500 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const client = new OllamaClient();
    const res = await client.listModels({ baseUrl: 'http://localhost:11434/v1' });
    expect(res.ok).toBe(true);
    expect((res.body.data as Array<{ id: string }>)[0].id).toBe('llama3.2:latest');
  });

  it('renders Configuration tab next to Chat with live .env client markers and section switching', async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (String(url) === '/api/providers/status') {
        return new Response(
          JSON.stringify({
            providers: [
              {
                kind: 'litellm',
                clientClass: 'LiteLLMClient',
                label: 'LiteLLM Proxy',
                envKeyVar: 'LITELLM_API_KEY',
                envUrlVar: 'LITELLM_BASE_URL',
                configured: true,
                apiKeyConfigured: true,
                baseUrlConfigured: true,
                baseUrl: 'http://localhost:4100/v1',
                baseUrlSource: 'env',
                requiresApiKey: false,
                notes: 'Loaded from .env: LITELLM_API_KEY, LITELLM_BASE_URL',
              },
              {
                kind: 'ollama',
                clientClass: 'OllamaClient',
                label: 'Ollama Local',
                envKeyVar: 'OLLAMA_API_KEY',
                envUrlVar: 'OLLAMA_BASE_URL',
                configured: false,
                apiKeyConfigured: false,
                baseUrlConfigured: false,
                baseUrl: 'http://localhost:11434/v1',
                baseUrlSource: 'default',
                requiresApiKey: false,
                notes: 'Optional .env vars: OLLAMA_API_KEY, OLLAMA_BASE_URL',
              },
            ],
            timestamp: Date.now(),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<App />);
    const nav = screen.getByRole('navigation');
    const configTab = within(nav).getByRole('button', { name: 'Configuration' });
    expect(within(nav).getByRole('button', { name: 'Chat' })).toBeInTheDocument();
    expect(configTab).toBeInTheDocument();

    fireEvent.click(configTab);
    const view = screen.getByTestId('configuration-tab-view');
    expect(view).toBeInTheDocument();

    await waitFor(() => {
      expect(within(view).getByText('LiteLLMClient')).toBeInTheDocument();
      expect(within(view).getByText('OllamaClient')).toBeInTheDocument();
      expect(within(view).getByTestId('env-badge-litellm')).toHaveTextContent('.env');
    });

    // Switch through Configuration tab sub-sections
    fireEvent.click(within(view).getByRole('tab', { name: /Prompts & Suites/i }));
    expect(within(view).getByText('Prompt Test Suites')).toBeInTheDocument();

    fireEvent.click(within(view).getByRole('tab', { name: /Models/i }));
    expect(within(view).getByText(/Add Models & Catalog/i)).toBeInTheDocument();

    fireEvent.click(within(view).getByRole('tab', { name: /Files & cURL/i }));
    expect(within(view).getByText('Endpoint File Manager')).toBeInTheDocument();

    fireEvent.click(within(view).getByRole('tab', { name: /History & Sync/i }));
    expect(within(view).getByText(/Supabase PostgreSQL Sync/i)).toBeInTheDocument();
  });
});
