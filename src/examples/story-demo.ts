import { spec } from "node:test/reporters";
import { GraphEngine } from "../GraphEngine.js";
async function main(){
    console.log("Building a sample Harry-potter graph");

    const graph = new GraphEngine();
    const harryId = graph.createNode({
        label:"main character",
        props:{name:"Harry potter" , age:11}
    });
    console.log("\nHarryId: ",harryId);
    const duelId = graph.createNode({
        label:"event",
        props:{name:"Final duel",location:"Hogwarts"}
    });
    console.log("\nDuelId:",duelId);
    const HogwartsId = graph.createNode({
        label:"Location",
        props:{name:"Hogwarts School of Witchcraft and Wizardry",address:"Scotland"}
    });
        console.log("\nHogwartsId:",HogwartsId);
    const hermionId = graph.createNode({
        label:"character",
        props:{name:"Hermione Granger",age :11}
    });
    graph.createEdge({
        label:"participates_in",
        from:hermionId,
        to:duelId,
        props:{role:'supporter'}
    });
    const edge1 =graph.createEdge({
        label:"participates_in",
        from:harryId,
        to:duelId,
        props:{role:"protagonist"}
    });

      console.log("\nEdge1:",edge1);

    const edge2 = graph.createEdge({
        label:'occurs-at',
        from:duelId,
        to:HogwartsId,
        props:{specificLocation:"Great Hall"}
    });
      console.log("\n Edge2:",edge2);
    const edge3 = graph.createEdge({
        label:"lives-in",
        from:harryId,
        to:HogwartsId,
        props:{since:"1991"}
    });
      console.log("\n Edge3:",edge3);
      // Antagonist node
     
    const voldermortId = graph.createNode({
        label:"Antagonist",
        props:{name:"Lord Voldemort",age:71}
    });
    console.log("\nVoldermortId:",voldermortId);

    const edge4 = graph.createEdge({
        label:"participates_in",
        from:voldermortId,
        to:duelId,
        props:{role:"antagonidt",opponent:"Harry Potter"}
    });
    console.log("\n Edge4:",edge4);

      // Reading data from the fraph

    const harry = graph.getNode(harryId);
    console.log("\n Character : ",harry);

    const duel = graph.getNode(duelId);
    console.log("\n Event :  ",duel);

    const hogwarts = graph.getNode(HogwartsId);
    console.log("\n location : ",hogwarts);

    const opponent = graph.getNode(voldermortId);
    console.log("\n Antagonist : ",opponent);

    const connetion1 =graph.getEdge(edge1);
    console.log("\n Connection 1 : ",connetion1);

    const connection2 = graph.getEdge(edge2);
    console.log("\n Connection 2 : ",connection2);
    
    const connection3 = graph.getEdge(edge4);
    console.log("\n Connection 3 : ",connection3);

    //Finding Neighbors
    console.log("\n Finding Neighbors of Nodes ( <`'> )");

    const harryNeighbors = graph.neighbors(harryId);
    console.log("\n Harry's Neighbors :",harryNeighbors);

    const harryOutbound=graph.neighbors(harryId,{direction:"outbound"});
    console.log("\n Harry's Outbound Neighbors :",harryOutbound);

    const harryParticipatesIn = graph.neighbors(harryId,{
        direction:'outbound',
        edgeLabel:'participates_in'
    });
    console.log("\n Harry's participates_in Events :",harryParticipatesIn);

    const duelParticipants = graph.neighbors(duelId,{
        direction:'inbound',
        edgeLabel:'participates_in'
    });
    console.log("\n Duel Participants :",duelParticipants);

    console.log("\n Participant details :");

    duelParticipants.forEach(participantId => {
        const participant = graph.getNode(participantId);
        console.log(` - ${participant?.props.name} (${participant?.label})`);
    });



    //subgrapph expansion
    console.log("\n subgraph expansion");
    const harrySubgraph = graph.subgraph([harryId],{depth:1});
    console.log("Harry's 1 level subgraph: ");
    console.log(`Nodes: ${harrySubgraph.nodes.length}\n egdes : ${harrySubgraph.edges.length}`);

    console.log("\n Harry's 2 level subgraph");
    const harrySubgraph2 = graph.subgraph([harryId],{depth:2});
    console.log(`Nodes: ${harrySubgraph2.nodes.length}\n edges : ${harrySubgraph2.edges.length}`);

    console.log("\n All nodes in the subgraph");


    harrySubgraph2.nodes.forEach(node=>{
        console.log(` -${node.props.name} ${node.label}`);
    });

    const eventGraph = graph.subgraph([duelId],
        {depth:2,
        edgeLabels:['participates_in']

        });
        console.log("\nHarry's evnent-focused subgraph:");
        console.log(`Nodes: ${eventGraph.nodes.length}`);
        eventGraph.nodes.forEach(node=>{
            console.log(`- ${node.props.name}`);
        });
 const duelContext = graph.subgraph([duelId],{depth:1});
 console.log("everyone involved in the duel: " , duelContext.nodes.map(node=>node.props.name));

 // save and laod graph

 console.log("\n Exporting graph to JSON");

 const savedGraph = graph.toJSON();
 console.log(`Exprted graph with ${savedGraph.nodes.length} nodes and ${savedGraph.edges.length} edges`);

 console.log("\n sample JSON (First node)");
 console.log(JSON.stringify(savedGraph.nodes[0],null,));

 //create a new graph and load from JSON

 console.log("\ncreating a new graph and loading from JSON");
 const newGraph = new GraphEngine();
 newGraph.fromJSON(savedGraph);

 const restoredHarry =newGraph.getNode(harryId);
 console.log('\n restored Harry: ' , restoredHarry);

 const restoreDuel = newGraph.neighbors(duelId,{
    direction:'inbound',
    edgeLabel:'participates_in'
 });
 console.log("\n restored duel participants:" , restoreDuel.length);
}
main();