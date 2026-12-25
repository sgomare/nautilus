import type { DetailedAiOutput, PreliminaryAiOutput, ExecutiveAiOutput } from '@nautilus/shared';

// ==============================================================================
// Deterministic dev fixtures used when AI_MOCK=true. They exercise the full
// pipeline (validation, storage, review workflow, PDF, email) without calling
// Gemini. This module must never be used in production (guarded in env.ts).
// ==============================================================================

export function mockPreliminaryOutput(): PreliminaryAiOutput {
  return {
    architectureSummary:
      'The diagram shows a three-tier web application: a load balancer in front of stateless API servers, a relational database for primary storage, and a cache layer. An analytics pipeline pulls data from the database into a warehouse for reporting. [MOCK DATA - development fixture]',
    technologies: ['AWS', 'Application Load Balancer', 'EC2 / compute fleet', 'PostgreSQL', 'Redis', 'ETL pipeline', 'Data warehouse'],
    components: [
      {
        name: 'Load Balancer',
        type: 'Networking',
        role: 'Distributes inbound traffic across API servers.',
        observations: 'Visible in diagram; TLS termination point not labeled.',
      },
      {
        name: 'API Server Fleet',
        type: 'Compute',
        role: 'Runs the application business logic.',
        observations: 'Shown as multiple instances; autoscaling configuration is not visible (assumed).',
      },
      {
        name: 'Primary Database',
        type: 'Data store',
        role: 'System of record for application data.',
        observations: 'Single instance shown; replication/HA posture not visible.',
      },
      {
        name: 'Analytics Warehouse',
        type: 'Data',
        role: 'Receives extracted data for reporting.',
        observations: 'Connected via an ETL step; refresh frequency unknown.',
      },
    ],
    strengths: [
      'Clear separation between presentation, application and data tiers.',
      'Stateless API tier enables horizontal scaling.',
      'Dedicated analytics path avoids reporting load on the production database.',
    ],
    weaknesses: [
      'No visible high-availability configuration for the primary database (single point of failure).',
      'No dedicated environment separation (dev/staging/prod) is shown.',
      'Observability (logging, monitoring, alerting) components are not depicted.',
    ],
    aiOpportunities: [
      {
        title: 'Intelligent document processing',
        description: 'Add an LLM-based extraction service to automate processing of inbound documents, integrated via a queue in front of the API tier.',
        feasibility: 'High',
        implementationComplexity: 'Medium',
      },
      {
        title: 'Predictive analytics on warehouse data',
        description: 'Use the existing warehouse to train demand/forecasting models surfaced in dashboards.',
        feasibility: 'Medium',
        implementationComplexity: 'Medium',
      },
    ],
    feasibilityRating: 'Medium',
    roiPotential: 'Medium',
    topRisks: [
      {
        risk: 'Single point of failure at the database tier could cause extended outages.',
        impact: 'High',
        likelihood: 'Medium',
        mitigation: 'Introduce replica with automated failover and tested recovery procedures.',
      },
      {
        risk: 'No visible observability stack delays detection of incidents and AI workload regressions.',
        impact: 'Medium',
        likelihood: 'High',
        mitigation: 'Add centralized logging, metrics and tracing before scaling AI workloads.',
      },
      {
        risk: 'Unknown data governance posture for warehouse data used by future AI features.',
        impact: 'Medium',
        likelihood: 'Medium',
        mitigation: 'Define data classification, access controls and retention policies for AI use.',
      },
    ],
    improvementOpportunities: [
      {
        area: 'Resiliency',
        recommendation: 'Add database replication and infrastructure-as-code for reproducible environments.',
        expectedBenefit: 'Reduced outage risk and faster recovery.',
      },
      {
        area: 'Observability',
        recommendation: 'Introduce metrics, logs and traces across all tiers.',
        expectedBenefit: 'Faster incident detection; essential before adding AI services.',
      },
      {
        area: 'AI readiness',
        recommendation: 'Introduce a queue/event layer to decouple AI workloads from the synchronous API path.',
        expectedBenefit: 'Isolates latency-sensitive AI calls and enables async processing.',
      },
    ],
    recommendedNextSteps: [
      'Confirm data volumes and query patterns for the primary database.',
      'Document current monthly infrastructure spend to enable cost modeling.',
      'Prioritize one AI use case aligned with the stated business objective.',
      'Address the database high-availability gap before AI workloads add load.',
    ],
    diagramObservations: [
      'A load balancer sits in front of multiple API server instances.',
      'One primary database and one cache are shown.',
      'An ETL step feeds a data warehouse.',
    ],
    assumptions: [
      'Autoscaling is assumed for the API tier (not visible).',
      'The cache is assumed to be Redis or similar (implementation not labeled).',
    ],
    limitations: [
      'This is a preliminary assessment based on a diagram; it is not a production-readiness review.',
      'Security configuration, IAM and network segmentation are not visible.',
    ],
  };
}

export function mockDetailedOutput(): DetailedAiOutput {
  return {
    executiveSummary:
      'The current architecture is a conventional three-tier design with a single-writer database and a batch analytics path. It can support initial AI adoption, but resiliency, observability and data-governance gaps should be addressed first. With moderate investment, the customer could deploy document-processing and forecasting AI use cases with measurable operational savings. [MOCK DATA - development fixture]',
    architectureAnalysis:
      'The diagram shows inbound traffic terminating at a load balancer, stateless API servers, a primary relational database, a cache, and an ETL pipeline into a warehouse. Strengths include tier separation and horizontal scale-out of the API tier. Weaknesses include a single database instance, no visible environment separation, and no observability components. AI workloads would add variable load that the current design cannot isolate.',
    componentAnalyses: [
      {
        component: 'Primary Database',
        category: 'Data',
        analysis: 'Single instance is a resiliency and scalability bottleneck for both application and AI workloads.',
        risks: ['Single point of failure', 'Lock contention under AI batch loads'],
        recommendations: ['Enable streaming replicas', 'Separate analytical reads from the warehouse, not the primary'],
      },
      {
        component: 'API Server Fleet',
        category: 'Compute',
        analysis: 'Stateless and scalable, but synchronous integration of AI calls would couple latency to user-facing paths.',
        risks: ['Latency coupling with LLM calls'],
        recommendations: ['Route AI work through an async queue', 'Add circuit breakers around external model calls'],
      },
      {
        component: 'ETL Pipeline / Warehouse',
        category: 'Data',
        analysis: 'Batch-oriented; sufficient for reporting but not for real-time AI features.',
        risks: ['Stale features for real-time use cases'],
        recommendations: ['Add incremental/CDC ingestion for AI feature pipelines'],
      },
    ],
    feasibilityAssessment: {
      rating: 'Medium',
      rationale: 'Foundations are sound for incremental AI adoption; resiliency and observability gaps must be closed for production AI workloads.',
      conditionsForSuccess: [
        'Database high availability in place',
        'Observability stack deployed',
        'Data governance defined for AI use',
      ],
    },
    gaps: [
      {
        area: 'Resiliency',
        description: 'No database replica or failover visible.',
        severity: 'High',
        recommendation: 'Add synchronous/async replica with automated failover.',
      },
      {
        area: 'Observability',
        description: 'No logging/metrics/tracing components depicted.',
        severity: 'High',
        recommendation: 'Deploy centralized observability before AI rollout.',
      },
      {
        area: 'AI integration pattern',
        description: 'No async/queue layer to decouple model calls.',
        severity: 'Medium',
        recommendation: 'Introduce a queue and worker tier for AI tasks.',
      },
    ],
    aiOpportunities: [
      {
        title: 'Document intelligence pipeline',
        description: 'LLM-based extraction and classification of inbound documents, queued and processed asynchronously.',
        feasibility: 'High',
        implementationComplexity: 'Medium',
        expectedBusinessValue: 'Reduces manual processing effort per document; faster turnaround.',
        prerequisites: ['Document volume baseline', 'Data retention policy for extracted content'],
      },
      {
        title: 'Demand forecasting',
        description: 'Forecasting models trained on warehouse history, surfaced in operational dashboards.',
        feasibility: 'Medium',
        implementationComplexity: 'Medium',
        expectedBusinessValue: 'Better inventory/staffing decisions; depends on data quality.',
        prerequisites: ['Historical data quality audit', 'Feature pipeline'],
      },
    ],
    targetArchitecture: {
      description: 'Keep the three-tier core; add an async AI worker tier, database HA, observability stack, and a governed feature store fed by CDC from the primary database.',
      keyComponents: ['Queue/event bus', 'AI worker tier', 'Database replica', 'Observability stack', 'Feature store'],
      proposedChanges: [
        'Insert queue between API tier and AI workers',
        'Add DB replica with failover',
        'CDC from primary to warehouse/feature store',
        'Centralized logging/metrics/tracing',
      ],
      migrationNotes: 'Phase changes to avoid big-bang migration; keep synchronous paths untouched until AI workers prove stable.',
      mermaidDiagram:
        'flowchart TD\n  LB[Load Balancer] --> API[API Servers]\n  API --> Q[Queue / Event Bus NEW]\n  Q --> W[AI Worker Tier NEW]\n  W --> FS[Feature Store NEW]\n  API --> DB[(PostgreSQL)]\n  DB --> REPL[(Replica NEW)]\n  DB -->|CDC| WH[(Warehouse)]\n  FS --> WH\n  API --> OBS[Observability Stack NEW]\n  subgraph Added\n    Q\n    W\n    FS\n    REPL\n    OBS\n  end',
    },
    technologyRecommendations: [
      {
        area: 'Async processing',
        recommendation: 'Managed queue + serverless or containerized workers',
        rationale: 'Decouples LLM latency from user-facing paths; scales with job volume.',
      },
      {
        area: 'LLM gateway',
        recommendation: 'Central gateway with caching, rate limits and cost tracking',
        rationale: 'Controls spend and prevents duplicate model calls.',
      },
      {
        area: 'Observability',
        recommendation: 'OpenTelemetry-based tracing with model-call spans',
        rationale: 'Essential for debugging AI pipelines and controlling cost.',
      },
    ],
    costEstimates: {
      assumptions: [
        'Customer-provided monthly infrastructure cost is used as the verified baseline.',
        'LLM cost estimated from typical token volumes for document processing at moderate scale.',
        'Implementation cost expressed as engineering effort ranges.',
      ],
      currentInfrastructureMonthly: { min: null, max: null, currency: 'USD', basis: 'unknown', notes: 'No verified spend data was provided with this submission.' },
      targetInfrastructureMonthly: { min: 1200, max: 2500, currency: 'USD', basis: 'estimate', notes: 'Estimate for HA database + queue + workers + observability at moderate scale.' },
      llmCostsMonthly: { min: 300, max: 1500, currency: 'USD', basis: 'estimate', notes: 'Assumes moderate document volume; refine with real token telemetry.' },
      implementationCost: { min: 25000, max: 60000, currency: 'USD', basis: 'estimate', notes: 'Engineering effort for phased rollout; ranges reflect team rate variability.' },
      ongoingOperatingCostMonthly: { min: 1500, max: 4000, currency: 'USD', basis: 'estimate', notes: 'Infrastructure + LLM + monitoring overhead.' },
    },
    roiAnalysis: {
      scenarios: [
        {
          name: 'conservative',
          annualOperationalSavings: { min: 15000, max: 30000, currency: 'USD', basis: 'estimate', notes: 'Manual document processing hours saved at low adoption.' },
          requiredInvestment: { min: 25000, max: 60000, currency: 'USD', basis: 'estimate', notes: 'Implementation range.' },
          paybackPeriodMonths: 24,
          rationale: 'Low-end savings against high-end investment yields a slow but positive payback.',
        },
        {
          name: 'moderate',
          annualOperationalSavings: { min: 40000, max: 70000, currency: 'USD', basis: 'estimate', notes: 'Mid adoption with measurable throughput gains.' },
          requiredInvestment: { min: 25000, max: 45000, currency: 'USD', basis: 'estimate', notes: 'Phased implementation.' },
          paybackPeriodMonths: 12,
          rationale: 'Balanced assumption set.',
        },
        {
          name: 'optimistic',
          annualOperationalSavings: { min: 80000, max: 120000, currency: 'USD', basis: 'estimate', notes: 'High adoption across multiple processes.' },
          requiredInvestment: { min: 25000, max: 45000, currency: 'USD', basis: 'estimate', notes: 'Phased implementation.' },
          paybackPeriodMonths: 7,
          rationale: 'Upper bound assumes broad process coverage.',
        },
      ],
      assumptions: [
        'Savings derive from labor-hour reduction, not revenue uplift (no revenue data provided).',
        'All figures are estimates; none are verified financial commitments.',
      ],
      paybackCalculable: true,
      insufficientDataNotes: [
        'No verified current infrastructure spend was provided; baseline costs are estimates.',
        'Document volumes and processing times are unknown; savings ranges are wide.',
      ],
    },
    implementationComplexity: {
      rating: 'Medium',
      rationale: 'Incremental changes to an existing three-tier design; no replatforming required.',
      estimatedPhases: 4,
      keyDependencies: ['Database HA work', 'Observability rollout', 'Data governance sign-off'],
    },
    securityCompliance: {
      considerations: [
        'Data residency and PII handling for documents sent to LLM providers.',
        'Least-privilege IAM for AI worker tier.',
        'Encryption in transit and at rest for the feature store.',
      ],
      potentialGaps: [
        'No visible WAF/bot protection at the edge.',
        'Secrets management not depicted.',
      ],
      recommendations: [
        'Add edge protections and secrets manager.',
        'Define LLM data-processing agreements and retention limits.',
      ],
    },
    risks: [
      {
        risk: 'LLM cost overruns without gating.',
        likelihood: 'Medium',
        impact: 'Medium',
        mitigation: 'Gateway with budgets, caching and per-feature cost telemetry.',
      },
      {
        risk: 'Database resiliency gap delays AI rollout.',
        likelihood: 'High',
        impact: 'High',
        mitigation: 'Sequence HA work as phase 1.',
      },
      {
        risk: 'PII leakage into model prompts.',
        likelihood: 'Medium',
        impact: 'Critical',
        mitigation: 'PII redaction layer and provider data-processing agreements.',
      },
    ],
    roadmap: [
      {
        phaseNumber: 1,
        title: 'Foundation hardening',
        suggestedDuration: '4-6 weeks',
        activities: ['Database HA', 'Observability stack', 'Secrets management'],
        expectedOutcomes: ['Resilient baseline', 'Full visibility into workloads'],
      },
      {
        phaseNumber: 2,
        title: 'AI integration layer',
        suggestedDuration: '4-6 weeks',
        activities: ['Queue + worker tier', 'LLM gateway', 'PII redaction'],
        expectedOutcomes: ['Safe, cost-controlled model access'],
      },
      {
        phaseNumber: 3,
        title: 'Pilot use case',
        suggestedDuration: '6-8 weeks',
        activities: ['Document intelligence pilot', 'Evaluation harness', 'Cost/quality baselining'],
        expectedOutcomes: ['Measured ROI evidence'],
      },
      {
        phaseNumber: 4,
        title: 'Scale & optimize',
        suggestedDuration: 'Ongoing',
        activities: ['Expand use cases', 'Feature store', 'Continuous cost optimization'],
        expectedOutcomes: ['Scaled AI operations'],
      },
    ],
    finalRecommendations: [
      'Close resiliency and observability gaps before adding AI load.',
      'Start with the document intelligence pilot to generate measurable ROI evidence.',
      'Institute LLM cost governance from day one.',
      'Re-baseline financial estimates after 90 days of production telemetry.',
    ],
    assumptions: [
      'The diagram represents the production architecture.',
      'Customer goals favor operational efficiency over new revenue products.',
    ],
    dataQuality: {
      verifiedInputs: ['Architecture diagram', 'Stated business objective', 'Stated cloud provider'],
      estimates: ['All cost figures', 'All ROI scenarios', 'Payback periods'],
      missingInformation: [
        'Current monthly infrastructure spend',
        'Document/workload volumes',
        'Existing security tooling',
        'Team capacity and skills',
      ],
    },
  };
}

export function mockExecutiveOutput(): ExecutiveAiOutput {
  return {
    headline: 'AI adoption is feasible on the current architecture, but cost and scaling gaps need attention first.',
    summary:
      'The three-tier design is sound for the stated objective and can support an AI workload with modest changes. The main constraints are cost visibility (no infrastructure spend was provided) and the lack of an async tier for AI jobs. Addressing both before committing to a full build keeps risk low. [MOCK DATA - development fixture]',
    cards: [
      {
        label: 'Technical feasibility',
        value: 'High',
        detail: 'Existing three-tier stack supports AI workloads with an added async tier.',
      },
      {
        label: 'ROI potential',
        value: 'Cannot Determine',
        detail: 'No infrastructure cost or workload data provided; figures would be estimates.',
      },
      {
        label: 'Implementation complexity',
        value: 'Medium',
        detail: 'Queue, worker tier, and DB replica are the main additions.',
      },
      {
        label: 'Top risk',
        value: 'Uncontrolled LLM spend',
        detail: 'Without cost caps and caching, token costs can outgrow savings.',
      },
      {
        label: 'Time to value',
        value: '3-5 phases',
        detail: 'Pilot first, then scale once cost and latency are measured.',
      },
    ],
    keyFindings: [
      { finding: 'Three-tier core is suitable for AI workloads.', status: 'strength' },
      { finding: 'No async tier for AI jobs yet.', status: 'watch' },
      { finding: 'Database has no replica or failover.', status: 'critical' },
      { finding: 'Cost baseline missing from inputs.', status: 'watch' },
    ],
    topRisks: [
      { risk: 'LLM costs exceed budget without caching and caps.', impact: 'High' },
      { risk: 'Single database is a failure point during AI load.', impact: 'High' },
      { risk: 'No observability to measure AI job success.', impact: 'Medium' },
    ],
    recommendedNextSteps: [
      'Provide infrastructure cost and workload figures.',
      'Run a scoped AI pilot behind a queue.',
      'Add DB replica before scaling AI load.',
      'Define cost caps and caching policy.',
    ],
  };
}