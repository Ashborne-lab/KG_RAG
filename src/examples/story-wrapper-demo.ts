import { StoryGraphEngine }  from "../wrappers/story/StoryGraphEngine.js";

async function main(){
    console.log('story wrapper mode-HARRY POTTER \n');

    const story = new StoryGraphEngine();

    const harry = story.addCharacter({
        name:"Harry Potter",
        age:17,
        role:'protagonist'
    });
    const voldermort = story.addCharacter({
        name:'Lord Voldermort',
        age:71,
        role:'antagonist'
    });

    const hermione =story.addCharacter({
        name:'Hermione Granger',
        age:17,
        role:'supporing'
    })

    // locations

    const hogwarts = story.addLocation({
        name:'Hogwarts',
        type:'magical'
    });
    const greatHall = story.addLocation({
        name:'Great Hall',
        type:'indoor'
    });

    //events

    const finalBattle = story.addEvent({
        name:'Final Battle',
        importance:'major',
        timestamp:'08/02/1998'
    });

    story.characterParticipatesIn(harry,finalBattle,'Hero');
    story.characterParticipatesIn(hermione,finalBattle,'Ally');;
    story.characterParticipatesIn(voldermort,finalBattle,'villain');
    story.eventOccursAt(finalBattle,hogwarts,'climactic confrontation');

    console.log('\n stroy queuries\n');

    const battleParticipants = story.getEventParticipants(finalBattle);
    console.log(`final battle participants : ${battleParticipants.length}`);

    battleParticipants.forEach(charId=>{
        const char= story.getNode(charId);
        console.log(` -${char?.props.name} (${char?.props.role})`);
    });

    const harryEvents = story.getCharacterevents(harry);
    console.log(`Harry participates in ${harryEvents.length} events`);

    const battleLocation =story.getEventLocation(finalBattle);
    const location = story.getNode(battleLocation!);
    console.log(`\n final battle occurs at ${location?.props.name} `);
    // Full context for rag
    console.log('\n Building context for RAG ');

    const harryContext = story.getCharacterContext(harry,2);
    console.log(`context subgraph :${(harryContext as any).nodes.length} nodes
         and ${(harryContext as any).edges.length} edges`);

    console.log('\n context nodes');

    harryContext.nodes.forEach(node=>{
        console.log(`-${node.props.name} -(${node.label})`);
    });

    console.log('\n Running Story Validation:\n');
  
  const validation = story.validate();
  
  if (validation.valid) {
    console.log(' Story graph is valid!');
  } else {
    console.log(' Story graph has errors:');
    validation.errors.forEach(err => console.log(`  - ${err}`));
  }

  if (validation.warnings.length > 0) {
    console.log('\n Warnings:');
    validation.warnings.forEach(warn => console.log(`  - ${warn}`));
  }

  // Test timeline violation
  console.log('\n🧪 Testing Timeline Validation:\n');
  
  const laterEvent = story.addEvent({
    name: 'Sorting Ceremony',
    timestamp: '1991-09-01'
  });

  const earlierEvent = story.addEvent({
    name: 'Letter from Hogwarts',
    timestamp: '1991-07-24'
  });

  //  later event causes earlier event!
  story.eventcause(laterEvent, earlierEvent, 'Test violation');

  const validation2 = story.validate();
  
  if (!validation2.valid) {
    console.log(' Detected timeline violation:');
    validation2.errors.forEach(err => console.log(`  - ${err}`));
  }
}
main().catch(err => console.error('Error:', err));
