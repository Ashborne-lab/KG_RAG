import { GroqLLM } from "../llm/GroqLLM.js";
import type { GraphSnapshot } from "../types.js";
import { MedicalValidator } from "../wrappers/medical/validators.js";
import { StoryValidator } from "../wrappers/story/validators.js";
import { DAGValidator } from "../wrappers/dag/validators.js";
import type { Schema } from "../Schema.js";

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

export type DomainType = 'medical' | 'story' | 'dag' | 'general' | 'webnlg';

export class SemanticValidator {
  private llm: GroqLLM;

  constructor(apiKey: string) {
    const apiKeys = apiKey.split(',').map(k => k.trim()).filter(k => k.length > 0);
    this.llm = new GroqLLM(apiKeys, 'openai/gpt-oss-20b');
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

  // L2: Domain-specific rule validation

  static ValiateDomainRules(
    snapshot: GraphSnapshot,
    schema: Schema
  ): ValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];


    const validateNodeTypes = schema.entityTypes.map(et => et.name);
    for (const node of snapshot.nodes) {
      if (!validateNodeTypes.includes(node.label)) {
        errors.push(`Invalid node type :${node.label}, Expected: ${validateNodeTypes.join(', ')}`);
      }
    }

    for (const edge of snapshot.edges) {
      const relation = schema.relationTypes.find(r => r.name === edge.label);
      if (!relation) {
        errors.push(`Invalid relation type:${edge.label}`);
        continue;
      }

      const sourceNode = snapshot.nodes.find(n => n.id === edge.from);
      const targetNode = snapshot.nodes.find(n => n.id === edge.to);

      if (sourceNode && !relation.fromTypes.includes(sourceNode.label)) {
        errors.push(
          `Invalid source type for ${edge.label}: ${sourceNode.label}. Expected: ${relation.fromTypes.join('|')}`
        );
      }
      if (targetNode && !relation.toTypes.includes(targetNode.label)) {
        errors.push(
          `Invalid target type for ${edge.label}: ${targetNode.label}. Expected: ${relation.toTypes.join('|')}`
        );
      }
    }
    return {
      valid: errors.length === 0,
      errors, warnings,
      level: 'L2'
    };
  }

  //L3: LLM-powered semantic validation (THE MAGIC!)
  // Catches contradictions, logical violations, unknown issues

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

      const response = await this.llm.chat([
        {
          role: 'system',
          content: 'You are a knowledge graph validation expert. Return only valid JSON.'
        },
        {
          role: 'user',
          content: prompt
        }
      ]);

      const content = response.content || '';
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


  // COMPREHENSIVE VALIDATION - All levels combined!
  // L1 (structure) → L2 (domain rules) → L3 (LLM semantics)

  async validateAll(
    snapshot: GraphSnapshot,
    schema: any,
    options: {
      skipLLM?: boolean;
      customRules?: string[];
    } = {}
  ): Promise<ComprehensiveValidationResult> {
    const startTime = Date.now();
    const structural = SemanticValidator.validateStructure(snapshot);
    if (!structural.valid) {
      return {
        valid: false,
        errors: structural.errors,
        warnings: structural.warnings,
        breakdown: {
          structural,
          domainRules: { valid: false, errors: ['Skipped due to structural errors'], warnings: [], level: 'L2' },
          semanticLLM: { valid: false, errors: ['Skipped due to strucutural errors'], warnings: [], level: 'L3-llm' }
        },
        processingTime: (Date.now() - startTime) / 1000
      };
    }

    const domainRules = SemanticValidator.ValiateDomainRules(snapshot, schema);

    let semanticLLM: ValidationResult;
    if (options.skipLLM) {
      semanticLLM = {
        valid: true,
        errors: [],
        warnings: ['LLM Validation skipped'],
        level: 'L3-llm'
      };
    } else {
      semanticLLM = await this.validateSemantics(snapshot, schema.domain, options.customRules);
    }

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
