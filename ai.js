// Claude calls. Every feature here is optional: without ANTHROPIC_API_KEY the host copies
// topicPrompt() into claude.ai, and comments fall back to game.ruleComment().
import Anthropic from '@anthropic-ai/sdk';

const MODEL = 'claude-opus-5-5';
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
export const aiEnabled = Boolean(process.env.ANTHROPIC_API_KEY);
const client = aiEnabled ? new Anthropic() : null;

const EXAMPLE = {
  type: 'fact',
  title: { ko: '아시아 7개국 인구 순위', ja: 'アジア7か国の人口ランキング' },
  situation: { ko: '다음 7개국을 2025년 인구가 많은 순서대로 배열하세요.', ja: '次の7か国を2025年の人口が多い順に並べてください。' },
  criterion: { ko: '인구가 많은 순 (1위 = 가장 많음)', ja: '人口が多い順(1位=最も多い)' },
  asOf: { ko: '2025년 추계 (UN 세계인구전망 2024)', ja: '2025年推計(国連世界人口推計2024)' },
  items: [
    { name: { ko: '일본', ja: '日本' }, desc: { ko: '동아시아의 섬나라', ja: '東アジアの島国' }, emoji: '🇯🇵', fact: { ko: '약 1억 2,300만 명', ja: '約1億2,300万人' } },
    { name: { ko: '…', ja: '…' }, desc: { ko: '…', ja: '…' }, emoji: '', fact: { ko: '…', ja: '…' } },
  ],
  sources: [{ label: 'UN World Population Prospects 2024', url: 'https://population.un.org/wpp/' }],
};

export function topicPrompt(theme, count) {
  return `당신은 한일교류회에서 쓰는 "순위 합의형 컨센서스 게임"의 출제자입니다.
참가자는 항목을 기준에 따라 순서대로 배열하고, 팀 토론 후 정답과 비교해 점수를 받습니다.

테마: ${theme}
항목 수: ${count}개

규칙:
- 주제 유형을 고르세요. "fact"(사실·데이터형) 또는 "judgment"(상황 판단형).
- fact: 확인 가능한 공식 자료만 쓰고, 웹 검색으로 수치를 직접 확인하세요. 출처 URL과 기준 시점(연도, 조사 범위, 단위, 상품 규격 등)을 꼭 적으세요. 검증하지 못한 수치는 절대 쓰지 마세요.
- judgment: 계절·장소·날씨·시간·인원·구조 요청 가능 여부 같은 조건을 situation에 구체적으로 쓰고, 전문가 가이드나 신뢰할 수 있는 자료에 근거한 기준 순위를 만드세요. situation 끝에 "설정된 조건에 따른 기준 순위"라는 점을 밝히세요.
- 동점이 생기지 않는 항목만 고르세요.
- items는 정답 순서(1위부터)로 나열하세요.
- desc는 참가자에게 보이는 짧은 힌트입니다. 정답을 알 수 있는 수치나 순서를 넣지 마세요.
- fact는 정답 공개 때 보여줄 수치나 근거 한 문장입니다.
- 모든 텍스트는 한국어(ko)와 일본어(ja)로, 원어민에게 자연스럽게.

출력: 아래와 같은 형식의 JSON 객체 하나만, \`\`\`json 코드 블록으로 출력하세요. 다른 설명은 쓰지 마세요.
\`\`\`json
${JSON.stringify(EXAMPLE, null, 2)}
\`\`\``;
}

// Pulls the JSON object out of a model reply (or text pasted from claude.ai).
export function extractJson(text) {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
  return JSON.parse(body);
}

const textOf = (msg) => msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n');

export async function generateTopic(theme, count) {
  if (!client) throw new Error('API 키가 없습니다 / APIキーがありません');
  const messages = [{ role: 'user', content: topicPrompt(theme, count) }];
  for (let i = 0; i < 4; i++) {
    const msg = await client.beta.messages.stream({
      model: MODEL,
      max_tokens: 32000,
      betas: [FALLBACK_BETA],
      fallbacks: 'default',
      output_config: { effort: 'medium' },
      tools: [{ type: 'web_search_20260209', name: 'web_search', max_uses: 8 }],
      messages,
    }).finalMessage();
    if (msg.stop_reason === 'pause_turn') { // server-side search loop paused; send it back to resume
      messages.push({ role: 'assistant', content: msg.content });
      continue;
    }
    if (msg.stop_reason === 'refusal') throw new Error('AI가 생성을 거절했습니다 / AIが生成を拒否しました');
    return extractJson(textOf(msg));
  }
  throw new Error('AI 응답이 끝나지 않았습니다 / AIの応答が完了しませんでした');
}

const COMMENT_SCHEMA = {
  type: 'object',
  properties: { ko: { type: 'string' }, ja: { type: 'string' } },
  required: ['ko', 'ja'],
  additionalProperties: false,
};

// ctx: {topicTitle, criterion, teamName, score, rank, teamCount, indivAvg, rows: [{name, team, answer}]}
export async function teamComment(ctx) {
  const msg = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 2000,
    betas: [FALLBACK_BETA],
    fallbacks: 'default',
    output_config: { effort: 'low', format: { type: 'json_schema', schema: COMMENT_SCHEMA } },
    messages: [{
      role: 'user',
      content: `한일교류회 컨센서스 게임의 팀 결과에 한 줄 평을 써 주세요.
따뜻하고 유쾌하게, 구체적인 항목 하나를 언급하고, 비난은 하지 마세요.
ko는 한국어, ja는 같은 뜻의 자연스러운 일본어로, 각각 60자 이내 한 문장.
점수는 |팀 순위 - 정답 순위|의 합이며 낮을수록 좋습니다.

${JSON.stringify(ctx)}`,
    }],
  });
  if (msg.stop_reason === 'refusal') throw new Error('refusal');
  return JSON.parse(textOf(msg));
}
