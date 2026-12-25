import { preliminaryAiSchema, detailedAiSchema, executiveAiSchema, type PreliminaryAiOutput, type DetailedAiOutput, type ExecutiveAiOutput, type Assessment, type PreliminaryReport } from '@nautilus/shared';
import { env } from '../../config/env';
import { generateStructured as generateGeminiStructured, type AiResult, type DiagramInput } from './gemini';
import { generateStructured as generateOpenAiStructured } from './openai';
import { preliminaryResponseSchema, detailedResponseSchema, executiveResponseSchema } from './schemas';
import { preliminarySystemPrompt, preliminaryUserPrompt, detailedSystemPrompt, detailedUserPrompt, executiveSystemPrompt, executiveUserPrompt } from './prompts';
import { mockPreliminaryOutput, mockDetailedOutput, mockExecutiveOutput } from './mock';
import { downloadFile } from '../storage';
import { ApiError } from '../../utils/errors';

// ==============================================================================
// High-level AI workflows.
// ==============================================================================

// Provider dispatch: 'openai' routes to any OpenAI-compatible endpoint
// (including a local LLM server); everything else uses the Gemini client.
// Both clients honour AI_MOCK internally.
const generateStructured =
  env.AI_PROVIDER === 'openai' ? generateOpenAiStructured : generateGeminiStructured;

async function loadDiagram(assessment: Assessment): Promise<DiagramInput> {
  if (!assessment.file) {
    throw ApiError.unprocessable('Assessment has no architecture diagram attached');
  }
  const { buffer, contentType } = await downloadFile(assessment.file.path);
  const mimeType = contentType === 'application/octet-stream' ? assessment.file.contentType : contentType;
  return {
    mimeType,
    base64: buffer.toString('base64'),
    name: assessment.file.originalName,
  };
}

export async function generatePreliminary(assessment: Assessment): Promise<AiResult<PreliminaryAiOutput>> {
  const diagram = await loadDiagram(assessment);
  return generateStructured<PreliminaryAiOutput>({
    systemPrompt: preliminarySystemPrompt(),
    userPrompt: preliminaryUserPrompt(assessment),
    diagram,
    responseSchema: preliminaryResponseSchema,
    validate: (value) => preliminaryAiSchema.parse(value),
    mock: mockPreliminaryOutput,
  });
}

export async function generateDetailed(
  assessment: Assessment,
  preliminary: PreliminaryReport | null
): Promise<AiResult<DetailedAiOutput>> {
  const diagram = await loadDiagram(assessment);
  return generateStructured<DetailedAiOutput>({
    systemPrompt: detailedSystemPrompt(),
    userPrompt: detailedUserPrompt(assessment, preliminary),
    diagram,
    responseSchema: detailedResponseSchema,
    validate: (value) => detailedAiSchema.parse(value),
    mock: mockDetailedOutput,
  });
}

export async function generateExecutive(
  assessment: Assessment,
  preliminary: PreliminaryReport | null
): Promise<AiResult<ExecutiveAiOutput>> {
  const diagram = await loadDiagram(assessment);
  return generateStructured<ExecutiveAiOutput>({
    systemPrompt: executiveSystemPrompt(),
    userPrompt: executiveUserPrompt(assessment, preliminary),
    diagram,
    responseSchema: executiveResponseSchema,
    validate: (value) => executiveAiSchema.parse(value),
    mock: mockExecutiveOutput,
  });
}