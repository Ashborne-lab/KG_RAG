import { GraphEngine } from "../GraphEngine.js";
import { KGRAGEngine } from "../kg-rag/KGRAGEngine.js";

async function main() {
    console.log('KG-RAG engine demo\n');

    const graph =new GraphEngine();

    const harry =graph.createNode({
        label:'character',
        props: { name: 'Harry Potter', age: 17, role: 'protagonist' }
    });
     const voldemort = graph.createNode({
    label: 'Character',
    props: { name: 'Voldemort', age: 71, role: 'antagonist' }
  });

  const battle = graph.createNode({
    label: 'Event',
    props: { name: 'Final Battle', year: 1998 }
  });

  const hogwarts = graph.createNode({
    label: 'Location',
    props: { name: 'Hogwarts' }
    });

  graph.createEdge({
    label:'participates_in',
    from:harry,
    to:battle,
    });
   graph.createEdge({ from: voldemort,
     to: battle, 
     label: 'participates_in', 
    });
  graph.createEdge({ from: battle, 
    to: hogwarts,
     label: 'occurs_at'    
    });
    
    const ragEngine = new KGRAGEngine(graph);

    // Indexing document for Vector search
    ragEngine.indexNode(harry,
        'Harry Potter is a young wizard who survived Voldemort\'s killing curse as a baby.',
        {nodeId:harry,type:'character'}
    );
    ragEngine.indexNode(battle,
        'The Final Battle at Hogwarts was the climactic confrontation between Harry and Voldemort in 1998.',
        {nodeId:battle,type:'event'}
    );
    ragEngine.indexNode(voldemort,
         'Voldemort, the dark wizard, sought to kill Harry Potter and achieve immortality.',
         {nodeId:voldemort,type:'character'}
    );


    // test retreival
    const contet = ragEngine.retrieve("\nTell me about Harry Potter and the final battle");
    console.log('='.repeat(60));
    console.log(ragEngine.formatForLLM(contet));
  console.log('='.repeat(60));

}

main().catch(err=>console.error('Error: ' ,err));