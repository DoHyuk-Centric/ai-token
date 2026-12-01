// 모델 이름으로 제공사를 구분한다. Node와 브라우저가 함께 쓰므로 node: 모듈을 가져오지 않는다.

export function guessProvider(modelName = "") {
  const legacy = /^\(모델 미상\) (.+)$/.exec(modelName);
  if (legacy) return legacy[1];
  if (modelName.startsWith("claude")) return "Claude";
  if (/^(gpt|o\d|codex)/.test(modelName)) return "OpenAI";
  if (modelName.startsWith("gemini")) return "Google";
  return "기타";
}
