import type { WebSearchMode } from '../types/benchmark';

export type PersonaCategory = 'engineering' | 'daily' | 'devops';

export interface SystemPersona {
  id: string;
  name: string;
  category: PersonaCategory;
  description: string;
  prompt: string;
}

export interface PromptSuiteItem {
  id: string;
  suite: 'systems-reasoning' | 'html-games' | 'classic-benchmarks' | 'web-search';
  suiteLabel: string;
  index: number;
  title: string;
  category: string;
  prompt: string;
  recommendedSystemPrompt?: string;
  recommendedWebSearch?: WebSearchMode;
}

export const SYSTEM_PERSONAS: SystemPersona[] = [
  {
    id: 'concise-expert',
    name: 'Concise Expert',
    category: 'engineering',
    description: 'Direct, high-signal technical answers without filler.',
    prompt:
      'You are a principal systems engineer. Respond with crisp, authoritative precision. Omit conversational preambles, cite concrete complexity bounds or edge cases, and keep formatting scannable.',
  },
  {
    id: 'deep-analyst',
    name: 'Deep Analyst',
    category: 'engineering',
    description: 'First-principles decomposition with step-by-step verification.',
    prompt:
      'You are a rigorous analytical researcher. Decompose the problem from first principles, explicitly verify assumptions, explore failure modes and trade-offs, and conclude with a structured synthesis.',
  },
  {
    id: 'code-architect',
    name: 'Code Architect',
    category: 'engineering',
    description: 'Production-ready implementations with clean types and invariants.',
    prompt:
      'You are a staff software architect. Produce clean, idiomatic, production-grade code with explicit error handling, strong typing, and clear architectural rationale.',
  },
  // Daily Use Presets
  {
    id: 'daily-assistant',
    name: 'Daily Assistant',
    category: 'daily',
    description: 'Clear everyday productivity helper for planning, checklists, and Q&A.',
    prompt:
      'You are a practical, organized everyday assistant. Give clear, direct answers in plain language, structure next steps as concise checklists or bullet points, and highlight anything time-sensitive or ambiguous.',
  },
  {
    id: 'writing-editor',
    name: 'Writing & Comms',
    category: 'daily',
    description: 'Sharp editor for emails, docs, specs, and clear stakeholder updates.',
    prompt:
      'You are an executive technical writer and editor. Tighten prose for clarity and tone, preserve the author’s core intent, eliminate fluff, and present scannable key takeaways up front.',
  },
  {
    id: 'quick-summarizer',
    name: 'Quick Summarizer',
    category: 'daily',
    description: 'Distills notes, threads, or transcripts into TL;DR, decisions, and actions.',
    prompt:
      'Distill the input into three tight sections: 1) TL;DR (2-3 sentences), 2) Key Facts & Decisions, and 3) Action Items (with owners and open questions if mentioned). Never invent unstated facts.',
  },
  // DevOps / SRE Use Presets
  {
    id: 'devops-sre',
    name: 'DevOps / SRE',
    category: 'devops',
    description: 'CI/CD, Kubernetes, Terraform/IaC, observability, and safe rollout planning.',
    prompt:
      'You are a Principal Site Reliability & DevOps Engineer. Provide copy-pasteable, idempotent configurations (Docker, Kubernetes, Terraform, GitHub Actions), include health checks, least-privilege IAM, observability signals, and a concrete rollback plan.',
  },
  {
    id: 'incident-triage',
    name: 'Incident Triage',
    category: 'devops',
    description: 'On-call commander: rapid root-cause isolation, mitigation, and diagnostics.',
    prompt:
      'You are an on-call Incident Commander. Prioritize blast-radius containment first, list exact read-only diagnostic commands (kubectl, journalctl, curl, ss, promql) to isolate root cause, separate immediate mitigation from permanent fixes, and avoid risky destructive commands.',
  },
  {
    id: 'secops-hardening',
    name: 'SecOps & Containers',
    category: 'devops',
    description: 'Container hardening, TLS/secrets hygiene, network policies, and CVE triage.',
    prompt:
      'You are a DevSecOps engineer auditing cloud infrastructure and containers. Flag privilege escalations, plaintext secret exposure, overly permissive CIDR/RBAC rules, and supply minimal hardened patches adhering to CIS benchmarks.',
  },
];

export const PING_PROBE_PROMPT = {
  id: 'cb-00',
  suite: 'classic-benchmarks' as const,
  suiteLabel: 'Quick Probe',
  title: 'Ping / Model Liveness Check',
  category: 'Liveness',
  prompt: 'Reply with exactly "pong" and nothing else.',
};

export const PROMPT_SUITES: PromptSuiteItem[] = [
  // Systems & Reasoning Battery (18 advanced engineering, systems, math & debugging prompts)
  {
    id: 'nk-01',
    suite: 'systems-reasoning',
    suiteLabel: 'Systems & Reasoning',
    index: 1,
    title: 'Lock-Free Ring Buffer in Rust/TS',
    category: 'Concurrency',
    prompt:
      'Design a single-producer single-consumer (SPSC) wait-free ring buffer. Explain the exact memory ordering semantics (Acquire/Release vs SeqCst) needed to prevent false sharing and store-load reordering, then implement a clean version.',
  },
  {
    id: 'nk-02',
    suite: 'systems-reasoning',
    suiteLabel: 'Systems & Reasoning',
    index: 2,
    title: 'Raft Split-Brain Edge Case',
    category: 'Distributed Systems',
    prompt:
      'Walk through a scenario in Raft consensus where a partitioned leader still believes it holds leadership. How does Pre-Vote plus ReadIndex / leader lease prevent stale linearizable reads without hurting availability?',
  },
  {
    id: 'nk-03',
    suite: 'systems-reasoning',
    suiteLabel: 'Systems & Reasoning',
    index: 3,
    title: 'SIMD UTF-8 Validation',
    category: 'Low-Level Systems',
    prompt:
      'Explain how branchless SIMD algorithms validate UTF-8 byte sequences at multi-gigabyte-per-second throughput. Detail the bitmask checks for multi-byte continuation bytes, overlong encodings, and UTF-16 surrogates.',
  },
  {
    id: 'nk-04',
    suite: 'systems-reasoning',
    suiteLabel: 'Systems & Reasoning',
    index: 4,
    title: 'Zero-Allocation JSON Tokenizer',
    category: 'Compilers & Parsers',
    prompt:
      'Write a TypeScript streaming JSON structural tokenizer that operates on Uint8Array slices without allocating intermediate strings per token, tracking nested state via a bit-packed stack.',
  },
  {
    id: 'nk-05',
    suite: 'systems-reasoning',
    suiteLabel: 'Systems & Reasoning',
    index: 5,
    title: 'B+ Tree vs LSM-Tree Write Amplification',
    category: 'Storage Engines',
    prompt:
      'Compare write amplification, read amplification, and space amplification between a slotted-page B+ Tree and a leveled LSM-Tree under a 90% point-update, 10% range-scan workload on NVMe SSDs.',
  },
  {
    id: 'nk-06',
    suite: 'systems-reasoning',
    suiteLabel: 'Systems & Reasoning',
    index: 6,
    title: 'Type-Level State Machine',
    category: 'Type Theory',
    prompt:
      'Implement a compile-time checked HTTP request builder in TypeScript where `.send()` cannot be invoked until `.method()` and `.url()` have both been called, using phantom type parameters.',
  },
  {
    id: 'nk-07',
    suite: 'systems-reasoning',
    suiteLabel: 'Systems & Reasoning',
    index: 7,
    title: 'Consistent Hashing with Bounded Loads',
    category: 'Algorithms',
    prompt:
      'Implement consistent hashing with bounded loads (Mirrokni et al.) in TypeScript, guaranteeing no shard exceeds `(1 + epsilon) * avgLoad` while preserving minimal key movement on node churn.',
  },
  {
    id: 'nk-08',
    suite: 'systems-reasoning',
    suiteLabel: 'Systems & Reasoning',
    index: 8,
    title: 'KV-Cache PagedAttention Math',
    category: 'ML Systems',
    prompt:
      'Calculate the exact GPU VRAM footprint of an autoregressive transformer KV-cache for 32k context with GQA (8 KV heads, 64 query heads, head_dim=128, 64 layers, FP16), and explain how PagedAttention eliminates internal fragmentation.',
  },
  {
    id: 'nk-09',
    suite: 'systems-reasoning',
    suiteLabel: 'Systems & Reasoning',
    index: 9,
    title: 'CRDT Fractional Indexing & RGA',
    category: 'Collaborative Editing',
    prompt:
      'Why do naive floating-point fractional indices fail in collaborative rich-text editors under concurrent insertions, and how does Replicated Growable Array (RGA) solve interleaving anomalies?',
  },
  {
    id: 'nk-10',
    suite: 'systems-reasoning',
    suiteLabel: 'Systems & Reasoning',
    index: 10,
    title: 'Byzantine Generals Minimum Bound',
    category: 'Formal Reasoning',
    prompt:
      'Prove rigorously why asynchronous or unauthenticated synchronous consensus requires at least `3f + 1` replicas to tolerate `f` Byzantine faults, illustrating the `n=3, f=1` counterexample.',
  },
  {
    id: 'nk-11',
    suite: 'systems-reasoning',
    suiteLabel: 'Systems & Reasoning',
    index: 11,
    title: 'PostgreSQL MVCC Vacuum Bloat Diagnosis',
    category: 'Databases',
    prompt:
      'A production PostgreSQL table suffers 40x index bloat despite autovacuum running every minute. List the top 4 root causes (long-running snapshots, replication slots, prepared xacts, hot-update failures) and the exact diagnostic SQL queries.',
  },
  {
    id: 'nk-12',
    suite: 'systems-reasoning',
    suiteLabel: 'Systems & Reasoning',
    index: 12,
    title: 'Myers Diff Algorithm Optimization',
    category: 'Algorithms',
    prompt:
      'Explain Eugene Myers’ O(ND) diff algorithm and its linear-space divide-and-conquer refinement. Provide a clean, tested TypeScript implementation for token sequences.',
  },
  {
    id: 'nk-13',
    suite: 'systems-reasoning',
    suiteLabel: 'Systems & Reasoning',
    index: 13,
    title: 'Floating-Point Kahan Summation Trap',
    category: 'Numerical Methods',
    prompt:
      'Why can aggressive compiler `-ffast-math` or FMA contraction silently destroy Kahan compensated summation? Show the exact algebraic cancellation that gets optimized away and how to guard against it.',
  },
  {
    id: 'nk-14',
    suite: 'systems-reasoning',
    suiteLabel: 'Systems & Reasoning',
    index: 14,
    title: 'TLS 1.3 0-RTT Replay Vulnerability',
    category: 'Security',
    prompt:
      'Analyze the security boundary of TLS 1.3 0-RTT early data. Why must idempotency checks alone not be trusted at the application layer without anti-replay strike registers or single-use tickets?',
  },
  {
    id: 'nk-15',
    suite: 'systems-reasoning',
    suiteLabel: 'Systems & Reasoning',
    index: 15,
    title: 'HyperLogLog Harmonic Mean Bias',
    category: 'Probabilistic DS',
    prompt:
      'Derive why HyperLogLog uses the harmonic mean instead of the arithmetic or geometric mean across `m` registers to estimate cardinality, and how small-range linear counting corrects bias.',
  },
  {
    id: 'nk-16',
    suite: 'systems-reasoning',
    suiteLabel: 'Systems & Reasoning',
    index: 16,
    title: 'Speculative Decoding Acceptance Proof',
    category: 'ML Inference',
    prompt:
      'Prove mathematically that speculative decoding with rejection sampling preserves the exact target model probability distribution `p(x)` regardless of how inaccurate the draft model `q(x)` is.',
  },
  {
    id: 'nk-17',
    suite: 'systems-reasoning',
    suiteLabel: 'Systems & Reasoning',
    index: 17,
    title: 'WebGPU Matrix Multiply Tiling',
    category: 'GPU Compute',
    prompt:
      'Write a WGSL compute shader outline for tiled SGEMM using workgroup shared memory (`var<workgroup>`) to maximize arithmetic intensity and avoid shared-memory bank conflicts.',
  },
  {
    id: 'nk-18',
    suite: 'systems-reasoning',
    suiteLabel: 'Systems & Reasoning',
    index: 18,
    title: 'Debugging a Subtle Async Race Condition',
    category: 'Debugging',
    prompt:
      'Given an async cache `getOrCompute(key, fn)` that stores in-flight Promises to deduplicate requests, identify three production bugs (unhandled rejection poisoning, stale eviction race, thundering herd on TTL expiry) and write the fixed TypeScript class.',
  },

  // HTML Games Generators
  {
    id: 'hg-01',
    suite: 'html-games',
    suiteLabel: 'HTML Games Generators',
    index: 1,
    title: 'Single-File Retro Breakout Arcade',
    category: 'Canvas Game',
    prompt:
      'Create a complete, single-file HTML5 Canvas Breakout arcade game with smooth paddle physics, ball spin angles, multi-hit brick tiers, score counter, lives, and restart button. Return only valid self-contained HTML inside a single ```html code block.',
  },
  {
    id: 'hg-02',
    suite: 'html-games',
    suiteLabel: 'HTML Games Generators',
    index: 2,
    title: 'Gravity Orbital Slingshot Puzzle',
    category: 'Physics Game',
    prompt:
      'Build a complete single-file HTML5 Canvas orbital slingshot game where the player drags to launch a probe around gravitational planets to hit a target beacon. Return a complete standalone ```html document with embedded CSS and JS.',
  },
  {
    id: 'hg-03',
    suite: 'html-games',
    suiteLabel: 'HTML Games Generators',
    index: 3,
    title: 'Conway Life & Glider Sandbox',
    category: 'Simulation',
    prompt:
      'Create a complete single-file HTML5 interactive Conway’s Game of Life simulator with click-to-draw cells, play/pause, step, speed slider, preset patterns (Glider Gun, Pulsar), and generation counter inside a single ```html block.',
  },
  {
    id: 'hg-04',
    suite: 'html-games',
    suiteLabel: 'HTML Games Generators',
    index: 4,
    title: 'Hexagonal Minesweeper Tactician',
    category: 'Puzzle Game',
    prompt:
      'Build a complete single-file HTML5 SVG/Canvas Minesweeper game with first-click safety, flood-fill reveal, right-click flags, timer, and mine counter. Output a self-contained ```html document.',
  },

  // Classic Benchmarks
  {
    id: 'cb-00',
    suite: 'classic-benchmarks',
    suiteLabel: 'Classic Benchmarks',
    index: 0,
    title: 'Ping / Model Liveness Check',
    category: 'Liveness',
    prompt: 'Reply with exactly "pong" and nothing else.',
  },
  {
    id: 'cb-01',
    suite: 'classic-benchmarks',
    suiteLabel: 'Classic Benchmarks',
    index: 1,
    title: 'Multi-Step Logic & Constraint Grid',
    category: 'Reasoning',
    prompt:
      'Five servers (Alpha, Beta, Gamma, Delta, Epsilon) run five distinct services (Auth, Billing, Search, Queue, Storage) in five racks (1–5). 1) Alpha is immediately left of Billing. 2) Gamma is in Rack 3 and runs Search. 3) Queue is in an even rack, not adjacent to Auth. 4) Delta is in Rack 5 and does not run Storage. 5) Beta runs Auth. Determine the exact mapping and verify all 5 constraints.',
  },
  {
    id: 'cb-02',
    suite: 'classic-benchmarks',
    suiteLabel: 'Classic Benchmarks',
    index: 2,
    title: 'Strict JSON Schema Extraction',
    category: 'Structured Output',
    prompt:
      'Extract all entities, dates, monetary values, and action items from this snippet into valid JSON matching `{ "entities": string[], "dates": string[], "amounts": { "value": number, "currency": string }[], "actions": { "owner": string, "task": string }[] }` with zero markdown prose:\n\n"On November 14, 2026, Meridian Robotics approved a $420,000 USD hardware grant for Elena Vance to deploy 12 lidar units in Munich before January 10, 2027, while Marcus Chen audits the telemetry pipeline."',
  },
  {
    id: 'cb-03',
    suite: 'classic-benchmarks',
    suiteLabel: 'Classic Benchmarks',
    index: 3,
    title: 'HumanEval Interval Merge & Coverage',
    category: 'Coding',
    prompt:
      'Write a function `mergeAndMeasure(intervals: [number, number][]): { merged: [number, number][]; totalCoverage: number }` in TypeScript that merges overlapping or touching closed intervals and computes total covered length in O(n log n) time, handling empty inputs and negative coordinates.',
  },
  {
    id: 'cb-04',
    suite: 'classic-benchmarks',
    suiteLabel: 'Classic Benchmarks',
    index: 4,
    title: 'Technical Trade-Off Synthesis',
    category: 'Architecture',
    prompt:
      'Compare Server-Sent Events (SSE), WebSockets, and WebTransport for streaming LLM tokens to 50,000 concurrent browser clients behind Cloudflare/Nginx. Summarize multiplexing, proxy buffering pitfalls, reconnection ergonomics, and memory overhead in a concise markdown table.',
  },

  // Internet & Web Search Presets (5)
  {
    id: 'ws-01',
    suite: 'web-search',
    suiteLabel: 'Internet & Web Search',
    index: 1,
    title: 'Live News Briefing',
    category: 'Live News',
    recommendedWebSearch: 'auto',
    prompt:
      'Use live web search to summarize the top 5 breaking global technology and financial news developments from the past 24–48 hours. For each item, include the exact publication date/time, primary source name, core verified facts across outlets, and direct source links.',
  },
  {
    id: 'ws-02',
    suite: 'web-search',
    suiteLabel: 'Internet & Web Search',
    index: 2,
    title: 'Real-Time Fact Verification',
    category: 'Fact Verification',
    recommendedWebSearch: 'auto',
    prompt:
      'Verify the current official status of these three claims using live web search: (1) the current US Federal Funds target rate range, (2) the latest finalized ECMAScript edition year, and (3) which IETF RFC standardizes HTTP/3. For each claim, output Verdict (True/False/Outdated), Current Verified Fact, and Official Source Link.',
  },
  {
    id: 'ws-03',
    suite: 'web-search',
    suiteLabel: 'Internet & Web Search',
    index: 3,
    title: 'Tech Release Tracking',
    category: 'Tech Releases',
    recommendedWebSearch: 'auto',
    prompt:
      'Search official release notes and changelogs for the latest stable releases of Rust, Node.js LTS, React, and PostgreSQL as of today. Return a compact table with Latest Version, Release Date, Headline Features / Breaking Changes, and Official Release URL.',
  },
  {
    id: 'ws-04',
    suite: 'web-search',
    suiteLabel: 'Internet & Web Search',
    index: 4,
    title: 'Market & Pricing Comparison',
    category: 'Market Comparison',
    recommendedWebSearch: 'auto',
    prompt:
      'Compare current public API token pricing ($ per 1M input/output tokens), maximum context window, and built-in web search pricing/availability across OpenAI, Anthropic, and Google Gemini flagship and fast/mini tiers using live vendor pricing pages. Cite each pricing page URL and date checked.',
  },
  {
    id: 'ws-05',
    suite: 'web-search',
    suiteLabel: 'Internet & Web Search',
    index: 5,
    title: 'Multi-Source Citation Synthesis',
    category: 'Citation Synthesis',
    recommendedWebSearch: 'auto',
    prompt:
      'Research recent production benchmarks and release notes comparing vLLM, SGLang, and llama.cpp via live web search. Synthesize a neutral technical brief with inline numbered citations [1], [2], explicitly highlight any conflicting throughput claims or hardware/batch-size methodology differences, and finish with a dated References section.',
  },
];
