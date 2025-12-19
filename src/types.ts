export type NodeId =string;
export type EdgeId =string;

export interface NodeProps{[k:string]:unknown}
export interface EdgeProps{[k:string]:unknown}

export interface NodeInput{
    id?:NodeId,
    label:string,
    props?:NodeProps;
}

export interface EdgeInput{
    id?: EdgeId,
    label:string,
    from:NodeId,
    to:NodeId,
    props?:EdgeProps;
}

export interface Node{
    id:NodeId,
    label:string,
    props:NodeProps;
}

export interface Edge{
    id:EdgeId,
    label:string,
    from:NodeId,
    to:NodeId,
    props:EdgeProps;
}

export interface GraphSnapshot{
    nodes:Node[],
    edges:Edge[]
} 
export interface SubgraphOptions{
  depth?:number,
  maxNodes?:number,
  edgeLabels?:string[]
};
export interface Subgraph{
  nodes:Node[],
  edges:Edge[]
};
export interface structureSchema{
    allowedNodeLabels:string[],
    allowedEdgeLabels:string[],
    edgeLabelConstraints:Array<{label:string,fromLabel:string,toLabel:string}>,
    requiredProps?:Record<string,string[]>
}