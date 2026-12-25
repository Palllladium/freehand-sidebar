export function turnNotice(event: Pick<FreehandEvent, 'status' | 'summary' | 'snapshot_warning'>): string | undefined {
  // Upstream may skip the file snapshot even if the answer succeeded.
  const warning = typeof event.snapshot_warning === 'string' ? event.snapshot_warning.trim() : '';
  const message = statusMessage(event);
  return warning ? [message, warning].filter(Boolean).join('\n') : message;
}

function statusMessage(event: Pick<FreehandEvent, 'status' | 'summary'>): string | undefined {
  switch (event.status) {
    case 'done': case 'replied': case 'idle': case 'running': case undefined: return;
    case 'stopped_usage_limit': return event.summary || 'Freehand reached the provider’s usage limit. Check ChatGPT Usage or your provider’s limits.';
    case 'stopped_refusal': return event.summary || 'The model declined to answer this message.';
    case 'interrupted': return event.summary || 'Stopped.';
    case 'no_reply': return 'Freehand finished without a text reply or a reported error.';
    default: return event.summary || 'Freehand stopped before delivering a reply.';
  }
}

export function lastTurn(history: FreehandEvent[]) {
  let index = history.length - 1;
  while (index >= 0 && history[index].type !== 'user') index--;
  if (index < 0) return;
  const events = history.slice(index + 1);
  return {
    user: history[index],
    answered: events.some(event => (event.type === 'assistant' && event.text?.trim()) || (event.type === 'finish' && event.summary?.trim())),
    reported: events.some(event => event.type === 'interrupt' || (event.type === 'turn_end' && turnNotice(event))),
  };
}

export function completeHistory(conversation: FreehandConversation, outcome?: FreehandEvent): FreehandConversation {
  if (conversation.state.busy || conversation.state.elsewhere) return conversation;
  const last = lastTurn(conversation.history);
  if (!last || last.reported) return conversation;
  if (outcome && turnNotice(outcome)) return { ...conversation, history: [...conversation.history, outcome] };
  if (last.answered) return conversation;
  return { ...conversation, history: [...conversation.history, { type: 'turn_end', status: 'no_reply' }] };
}
