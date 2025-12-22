import type { PopulationStats }   from "../agents/KGPopulator.js";
import type { BC5CDRDocument } from "./BC5CDRParser.js";
import { BC5CDRParser } from "./BC5CDRParser.js";

export interface EvaluationMetrics{
    precision:number;
    recall:number;
    f1:number;
    truePositives:number;
    falsePositives:number;
    falseNegatives:number
}

export interface BC5CDREvaluationResult{
    entityMetrics:EvaluationMetrics;
    relationMetrics:EvaluationMetrics;
    documentsProcessed:number;
    totalTime:number;
    detailedStats:{
    chemicalsExtracted: number;
    diseasesExtracted: number;
    relationsExtracted: number;
    goldChemicals: number;
    goldDiseases: number;
    goldRelations: number;
  };
}

export class BC5CDREvaluator{
    static evaluate(
        documents:BC5CDRDocument[],
        extractedEntities:Map<string,Set<string>>,
        extractedRelations:Map<string,Set<string>>
    ):BC5CDREvaluationResult{
let entityTP =0,entityFP=0,entityFN=0;
let relationTP=0,relationFP=0,relationFN=0;

let totalChemicals=0,totalDiseases=0,totalRelations=0;
let extractedChemicals=0,extractedDiseases=0,extractedRelationsCount=0;

for (const doc of documents){
    const gold=BC5CDRParser.getGoldStandard(doc);
    const extracted ={
        entities:extractedEntities.get(doc.pmid) || new Set(),
        relations:extractedRelations.get(doc.pmid) || new Set()
    };

    for(const goldEntity of gold.entities){
        if(extracted.entities.has(goldEntity)){
            entityTP++;
        }else{
            entityFN++;

        }

        if(goldEntity.startsWith('Chemical:')) totalChemicals++;
        if(goldEntity.startsWith('Disease:'))totalDiseases++;
    }

    for(const extractedEntity of extracted.entities){
        if(!gold.entities.has(extractedEntity)){
            entityFP++;
        }
         if (extractedEntity.startsWith('Chemical:')) extractedChemicals++;
        if (extractedEntity.startsWith('Disease:')) extractedDiseases++;
      }

      //relation evaluation

      for(const goldRel of gold.relations){
        if(extracted.relations.has(goldRel)){
            relationTP++;
        }else{
            relationFN++;
        }
        totalRelations++;
      }

        for (const extractedRel of extracted.relations) {
        if (!gold.relations.has(extractedRel)) {
          relationFP++;
        }
        extractedRelationsCount++;
      }
    }
    const entityMetrics=this.calculateMetrics(entityTP,entityFP,entityFN);
    const relationMetrics = this.calculateMetrics(relationTP, relationFP, relationFN);

      return {
      entityMetrics,
      relationMetrics,
      documentsProcessed: documents.length,
      totalTime: 0,
      detailedStats: {
        chemicalsExtracted: extractedChemicals,
        diseasesExtracted: extractedDiseases,
        relationsExtracted: extractedRelationsCount,
        goldChemicals: totalChemicals,
        goldDiseases: totalDiseases,
        goldRelations: totalRelations
      }
    };
}

    private static calculateMetrics(
        tp:number,
        fp:number,
        fn:number
    ):EvaluationMetrics{
        const precision= tp +fp > 0 ? tp / (tp+fp) : 0;
        const recall = tp + fn > 0 ? tp / (tp+fn) : 0;
        const f1 = precision + recall > 0 ? (2*precision*recall)/(precision+recall) : 0;

        return {
            precision,
            recall,
            f1,
            truePositives:tp,
            falsePositives:fp,
            falseNegatives:fn
        };
    }
}

