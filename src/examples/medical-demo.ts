import { mkdir } from "node:fs";
import { MedicalKG } from "../wrappers/medical/MedicalKG.js";

async function main(){
    console.log('Medical Knowledge Graph Demo\n');
    console.log('Building :BRCA1 Gene -> breastcancer pathways\n ');

    const medkg=new MedicalKG();

    const brca1Gene=medkg.addGene({
        name:'BRCA1',
        fullName:'Breast Cancer Type 1 Susceptibility Protein',
        chromosome:'17',
        function:'DNA repair and tumor suppression'
    });

    const brca1Protein=medkg.addProtein({
        name:'BRCA1 Protein',
        function:'Repairs DNA double-strand breaks',
        location:'Nucleus',
        molecularWeight:220
    });

    const breastCancer = medkg.addDisease({
        name:'Breast Cancer',
        type:'Cancer',
        symptoms:['breast lump','nipple discharge','pain'],
        prevalence:'1 in 8 women'
    });

    const ovarianCancer = medkg.addDisease({
        name:'Ovarian Cancer',
        type:'Cancer',
        symptoms:['abdominal bloating','pelvic pain'],
        prevalence:'1 in 78 women '
    });

    const tamoxifen = medkg.addDrug({
        name:'Tamoxifen',
        type:'Hormone therapy',
        dosage:'20mg daily',
        sideEffects:['hot flashes','nausea'],
        fdaApproved:true
    });

    const olaparib = medkg.addDrug({
        name: 'Olaparib',
        type: 'PARP inhibitor',
        dosage: '300mg twice daily',
        fdaApproved: true
    });

    const breast = medkg.addOrgan({
        name:'Breast',
        system: 'Reproductive',
        tissues: ['glandular', 'adipose', 'connective']
    });

    console.log('\n Building the relationships');

    medkg.geneEncodes(brca1Gene, brca1Protein, 'BRCA1 encodes BRCA1 protein');
    medkg.associatedWith(brca1Gene, breastCancer,
        'BRCA1 mutations increase risk 5-10x');
    medkg.associatedWith(brca1Gene, ovarianCancer,
        'BRCA1 mutations increase risk 10-30x');
    medkg.treats(tamoxifen, breastCancer, 'Reduces recurrence by 40%');
    medkg.treats(olaparib, breastCancer, 'PARP inhibitor for BRCA carriers');
    medkg.treats(olaparib, ovarianCancer, 'Extends survival in BRCA carriers');

    //Drug -> protein

    medkg.targets(olaparib, brca1Protein, 'Synthetic lethality with BRCA deficiency');
    console.log('Medical Queries:\n');

    //Q1:What proteins does BRCA1 encodes?

    const proteins = medkg.getGeneProteins(brca1Gene);
    console.log(`BRCA1 encodes ${proteins.length} protein(s):`);
    proteins.forEach(pid=>
    {
        const p=medkg.getNode(pid);
        console.log(`  -${p?.props.name}`);
    }
    )
    //Q2:What diseases is BRCA1 associated with ?
    const diseases =medkg.getGeneDisease(brca1Gene);
    console.log(`\nBRCA1 is associated with ${diseases.length} disease(s)`);
    diseases.forEach(did=>{
        const d = medkg.getNode(did);
        console.log(`  -${d?.props.name} (${d?.props.type})`);
    });

     const treatments = medkg.getDiseaseTreatments(breastCancer);
  console.log(`\nBreast Cancer treatments (${treatments.length}):`);
  treatments.forEach(drugId => {
    const drug = medkg.getNode(drugId);
    console.log(`   ${drug?.props.name} (${drug?.props.type})`);
  });

  // Q4: Get full context for medical Q&A
  console.log('\n Building disease context for RAG:\n');
  const context = medkg.getDiseaseContext(breastCancer, 2);
  console.log(`Context subgraph: ${context.nodes.length} nodes, ${context.edges.length} edges`);

  console.log('\nEntities in context:');
  context.nodes.forEach(node => {
    console.log(`  - ${node.props.name} (${node.label})`);
  });

  console.log('\n Medical KG Demo Complete!');

  console.log('\n Running Medical Validation');

  const validation = medkg.validate();
  if(validation.valid){
    console.log('Medical graph is valid');
  }else{
    console.log('Medical graph has Errors');
    validation.errors.forEach(err=>console.log(`-${err}`));
  }
  if(validation.warnings.length > 0) {
    console.log('\n Warnings : ');
    validation.warnings.forEach(warn => console.log(`- ${warn}`));
  }

  console.log('\n Testing circular Regulation Direction:\n');

  const p53Gene=medkg.addGene({
     name: 'TP53',
    fullName: 'Tumor Protein P53',
    function: 'Tumor suppressor'
  });

  const p53Protein = medkg.addProtein({
    name: 'p53 Protein',
    function: 'Cell cycle regulation'
  });
  //This is WRONG - protein cannot regulate its own gene directly
  medkg.getEngine().createEdge({
    from: p53Protein,
    to: p53Gene,
    label: 'regulates',
    props: {}
  });

   medkg.getEngine().createEdge({
    from: p53Gene,
    to: p53Protein,
    label: 'encodes',
    props: {}
  });


  const validation2=medkg.validate();

  if(validation2.warnings.length>0){
    console.log('Detected Circular regulation');
    validation2.warnings.forEach(warn=>console.log(`-${warn}`));
  }

}
main().catch(err => console.error('Error:', err));