import { preliminaryAiSchema, detailedAiSchema, type PreliminaryAiOutput, type DetailedAiOutput, type Assessment, type PreliminaryReport } from '@nautilus/shared';
import { generateStructured, type AiResult, type DiagramInput } from './gemini';
import { preliminaryResponseSchema, detailedResponseSchema } from './schemas';
import { preliminarySystemPrompt, preliminaryUserPrompt, detailedSystemPrompt, detailedUserPrompt } from './prompts';
import { mockPreliminaryOutput, mockDetailedOutput } from './mock';
import { downloadFile } from '../storage';
import { ApiError } from '../../utils/errors';

// ==============================================================================
// High-level AI workflows.
// ==============================================================================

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