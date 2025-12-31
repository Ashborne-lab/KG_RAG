import 'dotenv/config';
import Groq from 'groq-sdk';

async function testGroqAPI() {
  console.log('🔧 Testing Groq API Key...\n');

  const apiKey = process.env.GROQ_API_KEY;
  
  if (!apiKey) {
    console.error('❌ GROQ_API_KEY not found in .env file');
    return;
  }

  console.log(`📝 API Key: ${apiKey.substring(0, 20)}...${apiKey.substring(apiKey.length - 10)}`);

  try {
    const client = new Groq({ apiKey });

    console.log('\n📡 Sending test request to Groq API...');
    
    const response = await client.chat.completions.create({
      model: 'llama-3.1-8b-instant',
      messages: [
        {
          role: 'user',
          content: 'Say "API key is valid" if you receive this message.'
        }
      ],
      temperature: 0.3,
      max_tokens: 50
    });

    console.log('✅ API Key is VALID!\n');
    console.log('Response:', response.choices[0]?.message?.content);
    
  } catch (error: any) {
    console.error('❌ API Key Test Failed!\n');
    console.error('Error:', error.message);
    console.error('Status:', error.status);
    
    if (error.status === 401) {
      console.error('\n⚠️  This is an authentication error (401). Your API key is invalid or expired.');
      console.error('Solution: Get a new API key from https://console.groq.com/');
    }
  }
}

testGroqAPI();
