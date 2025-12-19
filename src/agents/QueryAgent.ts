import Groq from "groq-sdk";
import { MedicalKG } from "../wrappers/medical/MedicalKG.js";
import type {Node,Edge} from '../types.js';

export interface QueryResult{
    query:string;
    answer:string;
    entities:string[];
    subGraph:{
        nodes:Node[],
        edges:Edge[]
    };
    confidence:number,
    processingTime:number
};

export class QueryAgent{
    private groq:Groq;
    private kg:MedicalKG;
    private model: string = 'llama-3.1-8b-instant';
    constructor(apiKey:string,kg:MedicalKG){
        this.groq= new Groq({apiKey});
        this.kg=kg;
    }

   
  // Main query method - Natural language question answering
 
async query(question: string): Promise<QueryResult> {
  const startTime = Date.now();
  
  console.log(`\n Processing query: "${question}"\n`);

  // Step 1: Extract entities from question
  console.log(' Step 1: Extracting entities from query...');
  const entities = await this.extractEntitiesFromQuery(question);
  console.log(`   Found entities: ${entities.join(', ')}\n`);

  // Step 2: Find entity nodes in KG
  console.log(' Step 2: Finding entities in Knowledge Graph...');
  const entityNodes = this.findEntityNodes(entities);
  console.log(`   Found ${entityNodes.length} matching nodes\n`);

  if (entityNodes.length === 0) {
    return {
      query: question,
      answer: "I couldn't find any relevant information in the knowledge graph.",
      entities: entities,
      subGraph: { nodes: [], edges: [] },
      confidence: 0,
      processingTime: (Date.now() - startTime) / 1000
    };
  }

  // Step 3: Get relevant subgraph
  console.log('  Step 3: Retrieving relevant subgraph...');
  const subgraph = this.getRelevantSubgraph(entityNodes, question);
  console.log(`   Subgraph: ${subgraph.nodes.length} nodes, ${subgraph.edges.length} edges\n`);

  // Step 4: Build context from subgraph
  console.log(' Step 4: Building context from graph...');
  const context = this.buildContext(subgraph, question);
  console.log(`   Context length: ${context.length} chars\n`);

  // Step 5: Generate answer using LLM
  console.log(' Step 5: Generating answer with LLM...');
  const answer = await this.generateAnswer(question, context);
  console.log(`   Answer generated!\n`);

  const processingTime = (Date.now() - startTime) / 1000;

 
  return {
    query: question,
    answer: answer,
    entities: entities,
    subGraph: subgraph, 
    confidence: this.calculateConfidence(subgraph, entities),
    processingTime: processingTime
  };
}


    private async extractEntitiesFromQuery(question:string):Promise<string[]>{
        try{
            const response =await this.groq.chat.completions.create({
                model:this.model,
                messages:[
                    {
                        role: 'system',
                         content: 'You are an entity extraction expert. Extract all medical entities (genes, proteins, diseases, drugs, symptoms) mentioned in the query. Return only entity names, one per line.'
                    },
                    {
                        role: 'user',
                        content: `Extract entities from this query: "${question}"`
                    }
                ],
                temperature:0.1,
                max_tokens:200
            });
            const content =response.choices[0]?.message?.content || '';

            const entities=content.split('\n').map(e=>e.trim()).
            filter(e=>e.length >0 && !e.includes(':'))
            .map(e=>e.replace(/^[-*.]\s*/,''));

            return entities;
        }catch(error){
            console.error('Entity Extarction error : ' , error);    
            return this.extractKeywords(question);
        }

    }

    private extractKeywords(text:string):string[]{
        const words =text.split(/\s+/);
        const keywords:string[]=[];

        for(const word of words){
            const clean =word.replace(/[^a-zA-Z0-9]/g,'');
            if(clean.length >3 && /[A-Z]/ .test(clean)){
                keywords.push(clean);
            }
        }
        return keywords;
    }

    private findEntityNodes(entities:string[]):Node[]{
        const snapshot=this.kg.getEngine().toJSON();
        const foundNodes:Node[]=[];
        for(const entity of entities){
            const normalized =entity.toLowerCase();

            for(const node of snapshot.nodes){
                const nodeName = String(node.props.name || '').toLowerCase();

                if(
                    nodeName === normalized ||
                    nodeName.includes(normalized)||
                    normalized.includes(nodeName)
                ){
                    foundNodes.push(node);
                }
            }
        }
        return foundNodes;
    }

    private getRelevantSubgraph(
        seedNodes:Node[],
        question:string
    ):{nodes:Node[],edges:Edge[]}{
        const seedIds = seedNodes.map(n=>n.id);

        const subgraph=this.kg.getEngine().subgraph(seedIds,{
            depth:2,
            maxNodes:50
        });
        const relevantEdges = this.filterRelevantEdges(subgraph.edges,question);

        return{
            nodes:subgraph.nodes,
            edges:relevantEdges
        };
    }
    private filterRelevantEdges(edges:Edge[],question:string): Edge[]{
        const lowerQuestion =question.toLowerCase();

        const isTreatment = /treat|cure|therapy|drug|medication/i.test(question);
        const isSideEffect = /side effect|adverse|reaction/i.test(question);
        const isCause = /cause|lead to|result in|associated with/i.test(question);
        const isFunction = /function|role|do|encode/i.test(question);

        if(isTreatment){
            return edges.filter(e=>
                e.label.includes('treat')||
                e.label.includes('inhibit')||
                e.label.includes('prevent')
            );

        }

        if(isCause){
            return edges.filter(e=>
                e.label.includes('cause')||
                e.label.includes('associates')
            );
        }

        if(isSideEffect){
            return edges.filter(e=>
                e.label.includes('side_effect')
            );
        }
        if(isFunction){
            return edges.filter(e=>{
                e.label.includes('encode')||
                e.label.includes('regulate')
            });
        }
        return edges;
    }

    private buildContext(subgraph:{nodes:Node[]; edges:Edge[]},question:string):string{

        let context = 'KNOWLEDGE GRAPH CONTEXT:\n\n';

    // Add entities
        context += 'ENTITIES:\n';

        for(const node of subgraph.nodes){
            context += `- ${node.props.name}  (${node.label})`;

            if(node.props.chromosome){
                context+=`[Chromosome : ${node.props.Chromosome}]`;

            }
            if(node.props.function){
                context+= `[Function : ${node.props.function}]`;
            }
            context+='\n';
        }
        if(subgraph.edges.length >0){
            context+='\nRELATONSHIPS:\n';

            for(const edges of subgraph.edges){
                const source= subgraph.nodes.find(n=> n.id===edges.from);
                const target=subgraph.nodes.find(n=>n.id===edges.to);

                if(source && target){
                    context+=`-${source.props.name} ${edges.label.replace(/_/g,'')} 
                    ${target.props.name}\n`;

                }
            }
        }

        return context;
    }

    private async generateAnswer(question:string,context:string): Promise<string>{
        try{
            const response=await this.groq.chat.completions.create({
                model:this.model,
                messages:[
                  {  role: 'system',
            content: `You are a knowledgeable medical AI assistant. Answer questions based ONLY on the provided knowledge graph context. Be concise, accurate, and cite entities from the context. If the context doesn't contain enough information, say so.`
          },
          {
            role: 'user',
            content: `${context}\n\nQUESTION: ${question}\n\nProvide a clear, concise answer based on the knowledge graph above.`
          }
                ],
            temperature:0.3,
            max_tokens:300
            });
            return response.choices[0]?.message?.content || 'Unable to generate answer';

        }catch(error){
            console.error('Answer generating error',error);
            return 'Error generating answer';
        }
    }


private calculateConfidence(
  subgraph: { nodes: Node[]; edges: Edge[] },
  entitiesFound: string[]
): number {
  // No entities found = no confidence
  if (entitiesFound.length === 0) {
    return 0;
  }

  // Entities found but no graph data = low confidence
  if (subgraph.nodes.length === 0) {
    return 0.2;
  }

  // Has nodes but no edges = medium-low confidence
  if (subgraph.edges.length === 0) {
    return 0.4;
  }

  
  // More edges = better context = higher confidence
  const edgeScore = Math.min(subgraph.edges.length / 5, 1); 
  const nodeScore = Math.min(subgraph.nodes.length / 10, 1); 

  // Weight edges more heavily (relationships matter most!)
  const confidence = (edgeScore * 0.7) + (nodeScore * 0.3);

  // Boost if we have strong relationships
  if (subgraph.edges.length >= 3) {
    return Math.min(confidence + 0.1, 0.95); // Cap at 95%
  }

  return Math.max(confidence, 0.5); // Minimum 50% if we have edges
}



    //Batch quering.

    async queryBatch(questions:string[]):Promise<QueryResult[]>{
        const results:QueryResult[]=[];
        for(const question of questions){
            const result = await this.query(question);
            results.push(result);

            await new Promise(resolve=>setTimeout(resolve,100));
        }
        return results;
    }
}