import { ConversationMessage } from '../../domain/conversations/ai-conversation.entity';

export type buildUserPromptType = {
  question: string;
  ragContext: string | null;
  language?: 'vi' | 'en';
};

export interface IPromptBuilder {
  buildChatHistory(
    messages: ConversationMessage[],
  ): Array<{ role: string; parts: Array<{ text: string }> }>;
  getSystemPrompt(language?: 'vi' | 'en'): Promise<string>;
  buildUserPrompt(input: buildUserPromptType): string;
  buildDynamicTriagePrompt(userMessage: string): string;
}
