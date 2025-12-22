import { MultiDirectedGraph } from "graphology";
import type { MultiDirectedGraph as MultiDirectedGraphType } from "graphology";
import type { NodeId, NodeInput, Node, EdgeId, EdgeInput, Edge, GraphSnapshot ,Subgraph,SubgraphOptions} from "./types.js";
import { genId } from "./utils/id.js";

interface neighborOptions{
  direction?:"inbound" | "outbound" | "both",
  edgeLabel?:string;
}


export class GraphEngine {
  private g: MultiDirectedGraphType;

  constructor() {
    this.g = new MultiDirectedGraph({ type: "directed", multi: true });
  }

  createNode(input: NodeInput): NodeId {
    const id = input.id ?? genId();
    if (this.g.hasNode(id)) throw new Error(`Node with id ${id} already exists`);

    this.g.addNode(id, {
      label: input.label,
      props: input.props ?? {},
    });

    return id;
  }

  getNode(id: NodeId): Node | null {
    if (!this.g.hasNode(id)) return null;

    const attrs = this.g.getNodeAttributes(id) as {
      label: string;
      props?: Record<string, unknown>;
    };

    return {
      id,
      label: attrs.label,
      props: attrs.props ?? {},
    };
  }
  createEdge(input: EdgeInput): EdgeId {
    const id = input.id ?? genId();

    if (!this.g.hasNode(input.from)) {
      throw new Error(`Source node ${input.from} does not exist`);
    }
    if (!this.g.hasNode(input.to)) {
      throw new Error(`Target node ${input.to} does not exist`);
    }

    if (this.g.hasEdge(id)) {
      throw new Error(`Edge with id ${id} already exists`);
    }

    if (input.id) {
      this.g.addDirectedEdgeWithKey(input.id, input.from, input.to, {
        label: input.label,
        props: input.props ?? {},
      });
    } else {
      const edgeId = this.g.addDirectedEdge(input.from, input.to, {
        label: input.label,
        props: input.props ?? {},
      });
      return edgeId;
    }

    return id;
  }
  getEdge(id:EdgeId):Edge | null{
    if(!this.g.hasEdge(id)) return null;

    const attrs=this.g.getEdgeAttributes(id) as{
      id:EdgeId,
      label:string,
      props?: Record<string,unknown>;
    }
    const source =this.g.source(id);
    const target =this.g.target(id);
    return{
      id,
      label:attrs.label,
      from:source,
      to:target,
      props:attrs.props ?? {}
    };
  }
  neighbors(nodeid:NodeId,options:neighborOptions={}) : NodeId[]{
    if(!this.g.hasNode(nodeid)){
      throw new Error(`Node ${nodeid} does not eist`);
    }
    const direction = options.direction ?? 'both';
    const edgelabel = options.edgeLabel;

    let neighborIds:NodeId[]=[];
    if(direction === 'outbound' || direction ==='both'){
      const outNeighbors = this.g.outNeighbors(nodeid);
      neighborIds.push(...outNeighbors);
    }
    if(direction ==='inbound' || direction ==='both'){
      const inNeighbors = this.g.inNeighbors(nodeid);
      neighborIds.push(...inNeighbors);
    }
    // Filter by edge label if specified
    if(edgelabel){
      neighborIds = neighborIds.filter(neighborId =>{
        const edges = this.g.edges(nodeid,neighborId);

        return edges.some(edgeId =>{
          const attrs= this.g.getEdgeAttributes(edgeId) as {label:string};
          return attrs.label === edgelabel;
        });
      });

    }
    return [...new Set(neighborIds)];
  }

  // subgraph method to be implemented
  subgraph(seedIds:NodeId[],options:SubgraphOptions={}) : Subgraph{

    const depth=options.depth ??1;
    const maxNodes = options.maxNodes ?? 100;
    const edgeLabels = options.edgeLabels;

    for(const seedId of seedIds){
      if(!this.g.hasNode(seedId)){
        throw new Error(`Seed node ${seedId} does not exist`);
      }
    }

    const visitedNodes = new Set<NodeId>(seedIds);
    const subgraphEdges = new Set<EdgeId>;
    let currentLevel = [...seedIds];        // Nodes at current depth level


    for (   let level = 0; level < depth ;level++){
      const nextLevel:NodeId[]= [];
      for(const nodeId of currentLevel){
        const neighborIds = this.neighbors(nodeId,{direction:'both'});

        // processsing each neighbor
        for(const neighborId of neighborIds){
          if(visitedNodes.size >= maxNodes){
            console.warn(`Max Node limit reached ${maxNodes},stopping expansion`);
            break;
          }
          //Find edges between nodeId and neighborId by specific edgelables

          const edges = this.g.edges(nodeId,neighborId);
          const relevantEdges = edges.filter(edgeId =>{
            if(!edgeLabels) return true;

            const attrs = this.g.getEdgeAttributes(edgeId) as {label : string};
            return edgeLabels.includes(attrs.label);
          });
          for(const edgeId of relevantEdges){
            subgraphEdges.add(edgeId);
          
          if(!visitedNodes.has(neighborId)){
            visitedNodes.add(neighborId);
            nextLevel.push(neighborId);
          }
        }
    }
  }
      currentLevel = nextLevel;
      if(currentLevel.length === 0 ) break;
}
    //Construct subgraph nodes and edges
    const nodes :Node[]=[];
    for(const NodeId of visitedNodes){
      const node = this.getNode(NodeId);
      if(node) nodes.push(node);
    }

    const edges:Edge[]=[];
    for(const edgeId of subgraphEdges){
      const edge = this.getEdge(edgeId);
      if(edge) edges.push(edge);
    }
    return{nodes,edges};
}


// Export entire graph to json


toJSON(): GraphSnapshot{
  const nodeIds = this.g.nodes();
  const nodes : Node[]=nodeIds.map(nodeId=>{
    const node=this.getNode(nodeId);
    if(!node)
      throw new Error(`Node ${nodeId} not found  during export`);
    return node;
  });
  const edgeIds = this.g.edges();
  const edges : Edge[] = edgeIds.map(edgeId =>{
    const edge = this.getEdge(edgeId);
    if(!edge)
      throw new Error(`Edge ${edgeId} not found during export`);
    return edge;
  })
  return{nodes,edges};
}
// importing from json
fromJSON(snapshot:GraphSnapshot) : void{
  this.g.clear();
  for(const node of snapshot.nodes){
    this.createNode({
      id:node.id,
      label:node.label,
      props:node.props
    });
  }
  
  for(const edge of snapshot.edges){
    this.createEdge({
      id:edge.id,
      label:edge.label,
      from:edge.from,
      to:edge.to,
      props:edge.props
    });
  }

  console.log(`Imported graph with ${snapshot.nodes.length} nodes and ${snapshot.edges.length} edges`);
}
clear(): void {
  this.g.clear();
  }

}