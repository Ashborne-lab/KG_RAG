import Groq from "groq-sdk";
import type { GraphSnapshot } from "../types.js";
import { MedicalValidator } from "../wrappers/medical/validators.js";
import { StoryValidator } from "../wrappers/story/validators.js";
import { DAGValidator } from "../wrappers/dag/validators.js";

export interface ValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  level: 'L1' | 'L2' | 'L3-rule' | 'L3-llm';
}

export interface ComprehensiveValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  breakdown: {
    structural: ValidationResult;
    domainRules: ValidationResult;
    semanticLLM: ValidationResult;
  };
  processingTime: number;
}

export type DomainType = 'medical' | 'story' | 'dag' | 'general';

export class SemanticValidator {
  private groq: Groq;
  private model: string = 'llama-3.3-70b-versatile';

  constructor(apiKey: string) {
    this.groq = new Groq({ apiKey });
  }

  /**
   * L1: Fast structural validation
   * Checks schema, required fields, types
   */
  static validateStructure(snapshot: GraphSnapshot): ValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];

    // Check all nodes have required fields
    for (const node of snapshot.nodes) {
      if (!node.id || !node.label) {
        errors.push(`Node missing required fields: ${JSON.stringify(node)}`);
      }
      if (!node.props || !node.props.name) {
        warnings.push(`Node ${node.id} missing 'name' property`);
      }
    }

    // Check all edges have valid endpoints
    const nodeIds = new Set(snapshot.nodes.map(n => n.id));
    for (const edge of snapshot.edges) {
      if (!nodeIds.has(edge.from)) {
        errors.push(`Edge references non-existent source: ${edge.from}`);
      }
      if (!nodeIds.has(edge.to)) {
        errors.push(`Edge references non-existent target: ${edge.to}`);
      }
      if (!edge.label) {
        errors.push(`Edge missing label: ${edge.from} -> ${edge.to}`);
      }
    }

    return {
      valid: errors.length === 0,
      errors,
      warnings,
      level: 'L1'
    };
  }

  /**
   * L2: Domain-specific rule validation
   * Uses existing domain validators
   */
  static validateDomainRules(
    snapshot: GraphSnapshot,
    domain: DomainType
  ): ValidationResult {
    let result: ValidationResult;

    switch (domain) {
      case 'medical':
        const medResult = MedicalValidator.validateAll(snapshot);
        result = { ...medResult, level: 'L3-rule' as const };
        break;

      case 'story':
        const storyResult = StoryValidator.validateAll(snapshot);
        result = { ...storyResult, level: 'L3-rule' as const };
        break;

      case 'dag':
        const dagResult = DAGValidator.validateAll(snapshot);
        result = { ...dagResult, level: 'L3-rule' as const };
        break;

      case 'general':
      default:
        result = {
          valid: true,
          errors: [],
          warnings: ['No domain-specific rules for general domain'],
          level: 'L2'
        };
    }

    return result;
  }

  /**
   * L3: LLM-powered semantic validation (THE MAGIC!)
   * Catches contradictions, logical violations, unknown issues
   */
  async validateSemantics(
    snapshot: GraphSnapshot,
    domain: DomainType,
    customRules?: string[]
  ): Promise<ValidationResult> {
    try {
      // Build compact graph summary
      const summary = this.buildGraphSummary(snapshot);

      const prompt = `You are a ${domain} knowledge graph validator with expertise in detecting logical contradictions, semantic inconsistencies, and domain violations.

GRAPH SUMMARY:
${summary}

YOUR TASK:
1. Identify logical contradictions (e.g., "Drug X treats Disease Y" AND "Drug X causes Disease Y")
2. Find timeline violations (e.g., Event A causes Event B, but B happens before A)
3. Detect impossible relationships (e.g., Gene encodes two different proteins)
4. Flag semantic inconsistencies specific to ${domain} domain

${customRules ? `\nCUSTOM RULES TO CHECK:\n${customRules.join('\n')}` : ''}

IMPORTANT:
- Be strict but fair
- Only report REAL contradictions (not missing data)
- Provide specific entity names in errors
- Return ONLY valid JSON

OUTPUT FORMAT (strict JSON):
{
  "valid": boolean,
  "errors": ["error 1", "error 2"],
  "warnings": ["warning 1", "warning 2"]
}`;

      const response = await this.groq.chat.completions.create({
        model: this.model,
        messages: [
          {
            role: 'system',
            content: 'You are a knowledge graph validation expert. Return only valid JSON.'
          },
          {
            role: 'user',
            content: prompt
          }
        ],
        temperature: 0.1,
        max_tokens: 800
      });

      const content = response.choices[0]?.message?.content || '';
      const cleaned = this.cleanJSONResponse(content);
      const result = JSON.parse(cleaned);

      return {
        valid: result.valid !== false,
        errors: Array.isArray(result.errors) ? result.errors : [],
        warnings: Array.isArray(result.warnings) ? result.warnings : [],
        level: 'L3-llm'
      };

    } catch (error) {
      console.error('LLM validation error:', error);
      return {
        valid: true,
        errors: [],
        warnings: ['LLM validation failed - skipped'],
        level: 'L3-llm'
      };
    }
  }

  /**
   * COMPREHENSIVE VALIDATION - All levels combined!
   * L1 (structure) → L2 (domain rules) → L3 (LLM semantics)
   */
  async validateAll(
    snapshot: GraphSnapshot,
    domain: DomainType,
    options: {
      skipLLM?: boolean;
      customRules?: string[];
    } = {}
  ): Promise<ComprehensiveValidationResult> {
    const startTime = Date.now();

    // L1: Fast structural checks
    const structural = SemanticValidator.validateStructure(snapshot);
    if (!structural.valid) {
      return {
        valid: false,
        errors: structural.errors,
        warnings: structural.warnings,
        breakdown: {
          structural,
          domainRules: { valid: false, errors: ['Skipped due to structural errors'], warnings: [], level: 'L2' },
          semanticLLM: { valid: false, errors: ['Skipped due to structural errors'], warnings: [], level: 'L3-llm' }
        },
        processingTime: (Date.now() - startTime) / 1000
      };
    }

    // L2: Domain-specific rules
    const domainRules = SemanticValidator.validateDomainRules(snapshot, domain);

    // L3: LLM semantic validation (optional)
    let semanticLLM: ValidationResult;
    if (options.skipLLM) {
      semanticLLM = {
        valid: true,
        errors: [],
        warnings: ['LLM validation skipped'],
        level: 'L3-llm'
      };
    } else {
      semanticLLM = await this.validateSemantics(snapshot, domain, options.customRules);
    }

    // Combine results
    const allErrors = [
      ...structural.errors,
      ...domainRules.errors,
      ...semanticLLM.errors
    ];

    const allWarnings = [
      ...structural.warnings,
      ...domainRules.warnings,
      ...semanticLLM.warnings
    ];

    return {
      valid: allErrors.length === 0,
      errors: allErrors,
      warnings: allWarnings,
      breakdown: {
        structural,
        domainRules,
        semanticLLM
      },
      processingTime: (Date.now() - startTime) / 1000
    };
  }

  /**
   * Build compact summary of graph for LLM
   */
  private buildGraphSummary(snapshot: GraphSnapshot): string {
    const nodesByType: Record<string, string[]> = {};
    for (const node of snapshot.nodes) {
      if (!nodesByType[node.label]) {
        nodesByType[node.label] = [];
      }
      nodesByType[node.label]!.push(String(node.props.name || node.id));
    }

    let summary = `NODES (${snapshot.nodes.length} total):\n`;
    for (const [type, names] of Object.entries(nodesByType)) {
      summary += `- ${type} (${names.length}): ${names.slice(0, 10).join(', ')}${names.length > 10 ? '...' : ''}\n`;
    }

    summary += `\nRELATIONSHIPS (${snapshot.edges.length} total):\n`;
    for (const edge of snapshot.edges.slice(0, 30)) {
      const from = snapshot.nodes.find(n => n.id === edge.from);
      const to = snapshot.nodes.find(n => n.id === edge.to);
      if (from && to) {
        summary += `- ${from.props.name} --[${edge.label}]--> ${to.props.name}\n`;
      }
    }

    if (snapshot.edges.length > 30) {
      summary += `... and ${snapshot.edges.length - 30} more relationships\n`;
    }

    return summary;
  }

  /**
   * Clean LLM JSON response
   */
  private cleanJSONResponse(content: string): string {
    let cleaned = content.trim();

    // Remove markdown code blocks
    cleaned = cleaned.replace(/``````\s*/g, '');

    // Extract JSON object if wrapped in text
    const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      cleaned = jsonMatch[0];
    }

    return cleaned;
  }
}
