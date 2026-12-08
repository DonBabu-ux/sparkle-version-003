export type SecurityLearnMoreTopicId =
  | 'disappearing-messages'
  | 'allow-forwarding'
  | 'message-export-protection'
  | 'media-saving'
  | 'media-sharing'
  | 'screenshot-protection'
  | 'screen-recording-protection'
  | 'content-protection';

export interface SecurityLearnMoreTopic {
  id: SecurityLearnMoreTopicId;
  title: string;
  subtitle: string;
  summary: string;
  whatItDoes: string;
  whyItExists: string;
  whenEnabled: string;
  whenDisabled: string;
  affectedContent: string;
  bothParticipants: string;
  onSettingChange: string;
  osLimitations: string;
  cannotGuarantee: string;
}

export const SECURITY_LEARN_MORE_TOPICS: Record<SecurityLearnMoreTopicId, SecurityLearnMoreTopic> = {
  'disappearing-messages': {
    id: 'disappearing-messages',
    title: 'Disappearing Messages',
    subtitle: 'Automatic message expiry for new messages',
    summary:
      'Set a timer (30 seconds, 5 minutes, 1 hour, 24 hours, 7 days, or 30 days) so new messages in this conversation automatically expire using Sparkle server timestamps.',
    whatItDoes:
      'Disappearing Messages assigns an authoritative server expiry timestamp to new messages sent while the timer is active. Once that duration elapses, expired messages and associated temporary media are removed from conversation history, search results, and synced devices.',
    whyItExists:
      'Everyday conversations do not always need to remain stored forever. Enabling a timer helps participants keep sensitive or casual chats temporary by default.',
    whenEnabled:
      'Every new message sent after the timer is turned on receives an expiry timestamp calculated from Sparkle’s server clock. Expiry is not postponed simply because someone opens or reads a message.',
    whenDisabled:
      'New messages will no longer expire automatically and will stay in the conversation under normal retention rules.',
    affectedContent:
      'Applies to new text messages, photos, videos, voice notes, documents, and attachments sent after the setting becomes active. Existing messages keep their original retention or expiry timestamp.',
    bothParticipants:
      'Both participants share the same timer and see the active duration. Neither participant can silently change the timer without the other seeing the update.',
    onSettingChange:
      'Whenever someone enables, changes, or turns off Disappearing Messages, Sparkle records a shared system event in the conversation timeline visible to both participants.',
    osLimitations:
      'Syncing expiry across offline devices depends on the device reconnecting to Sparkle. Cached previews may briefly remain until the client refreshes.',
    cannotGuarantee:
      'Disappearing Messages does not prevent another participant from taking a screenshot, using an external camera, recording the screen, or manually copying text before a message expires. A copy forwarded earlier to another chat follows that destination chat’s own policies.',
  },
  'allow-forwarding': {
    id: 'allow-forwarding',
    title: 'Allow Forwarding',
    subtitle: 'Control redistribution to other Sparkle chats',
    summary:
      'Control whether messages shared in this conversation can be forwarded to other Sparkle conversations. When forwarding is turned off, participants will no longer be able to use Sparkle\'s forwarding feature to redistribute messages or attachments from this conversation. This helps keep shared conversations within their intended audience and gives participants greater control over how their content is redistributed. The setting applies to supported message types, including text, images, videos, documents and voice messages. Forwarding is controlled by the conversation\'s security settings and enforced by Sparkle\'s messaging services, not merely by hiding the forwarding button. This setting does not guarantee that someone cannot manually copy information, photograph their screen or reproduce content outside Sparkle.',
    whatItDoes:
      'Controls whether participants can use Sparkle’s message-forwarding endpoints and UI to forward messages or attachments from this conversation into other chats.',
    whyItExists:
      'Helps keep shared conversations within their intended audience and gives participants control over redistribution inside Sparkle.',
    whenEnabled:
      'Participants can forward messages from this conversation to other Sparkle conversations, provided Content Protection is not enabled.',
    whenDisabled:
      'All supported forwarding routes (HTTP API and real-time Socket.IO events) reject forwarding requests from this conversation.',
    affectedContent:
      'Applies to text messages, images, videos, documents, voice notes, audio, and multi-message forwarding.',
    bothParticipants:
      'Applies equally to both participants in the conversation and reflects the same authoritative state in both interfaces.',
    onSettingChange:
      'Turning forwarding on or off posts a shared Security Features & Message Control system message in the conversation timeline so both participants know immediately.',
    osLimitations:
      'Enforced across all official Sparkle web, desktop, and Android clients and backend APIs.',
    cannotGuarantee:
      'Does not guarantee that someone cannot manually copy text, take a photo with another device, or reproduce content outside Sparkle.',
  },
  'message-export-protection': {
    id: 'message-export-protection',
    title: 'Message Export Protection',
    subtitle: 'Restrict bulk conversation history export',
    summary:
      'Message Export Protection helps keep conversation history within Sparkle by restricting supported methods of exporting messages and attachments outside the application. When enabled, participants cannot use Sparkle\'s normal conversation-export functionality for protected content. This provides an additional layer of control over the distribution of private conversation history and shared attachments. Export protection is enforced through Sparkle\'s authorised export and data-access services. It does not guarantee that information cannot be manually copied, photographed, transcribed or captured using external methods.',
    whatItDoes:
      'Blocks supported bulk conversation-export features and server export endpoints for this conversation.',
    whyItExists:
      'Prevents bulk extraction of full chat transcripts and shared attachment archives outside Sparkle.',
    whenEnabled:
      'Sparkle’s export endpoint denies requests with an authorization error and disables export actions in conversation settings.',
    whenDisabled:
      'Participants can export eligible non-expired conversation history using Sparkle’s supported export route, unless Content Protection is enabled.',
    affectedContent:
      'Covers conversation message history, metadata, and supported attachment exports.',
    bothParticipants:
      'Applies to all participants in the conversation and keeps both settings screens synchronised.',
    onSettingChange:
      'Both participants receive a shared system message in the timeline and a corresponding Security Activity entry.',
    osLimitations:
      'Applies to Sparkle’s authorised export and data-access APIs.',
    cannotGuarantee:
      'Cannot guarantee that information visible on screen will not be manually copied, photographed, or transcribed outside Sparkle.',
  },
  'media-saving': {
    id: 'media-saving',
    title: 'Allow Media Saving',
    subtitle: 'Control saving shared media to devices',
    summary:
      'Control whether participants can use Sparkle\'s supported media-saving features for content shared in this conversation. When saving is disabled, Sparkle will restrict its normal download and save actions for protected media. This helps reduce the ability to store conversation attachments outside their original context and gives participants greater control over shared media. The setting is enforced through supported application interfaces and media-access permissions. It does not guarantee that content cannot be captured through an external camera, another device or unsupported operating-system methods.',
    whatItDoes:
      'Controls whether in-app Save to Device and download permissions are allowed for images, videos, audio, and documents shared in this conversation.',
    whyItExists:
      'Reduces casual saving of private conversation media onto local device storage.',
    whenEnabled:
      'Participants can save supported media from the chat or Media Viewer to their device, unless Content Protection is enabled.',
    whenDisabled:
      'Sparkle disables Save to Device actions and backend media permission checks return saving as restricted while preserving normal in-app viewing.',
    affectedContent:
      'Images, videos, voice notes, audio, and downloadable attachments in this conversation.',
    bothParticipants:
      'Applies to both participants and updates both users’ media permission state.',
    onSettingChange:
      'Updates the conversation timeline with a shared Security Features & Message Control event.',
    osLimitations:
      'Enforced through Sparkle’s supported application interfaces and media-access permission checks.',
    cannotGuarantee:
      'Cannot guarantee that content cannot be photographed with another device or captured via unsupported operating-system methods.',
  },
  'media-sharing': {
    id: 'media-sharing',
    title: 'Allow Media Sharing',
    subtitle: 'Control redistributing media via share routes',
    summary:
      'Control whether media shared in this conversation can be redistributed through Sparkle\'s supported sharing features. When disabled, Sparkle prevents supported sharing and forwarding routes from being used to redistribute protected media. This helps keep images, videos and other attachments within the intended conversation. Media-sharing restrictions apply to supported Sparkle features and must be checked by the backend. This setting cannot guarantee that someone will never reproduce, photograph or manually share content outside Sparkle.',
    whatItDoes:
      'Restricts in-app media sharing to other Sparkle chats and supported external OS share sheets from within Sparkle.',
    whyItExists:
      'Helps keep private images, videos, documents, and voice notes within their intended conversation.',
    whenEnabled:
      'Participants can use Sparkle’s supported share actions on eligible media unless Content Protection is active.',
    whenDisabled:
      'Sparkle blocks supported media-sharing and forwarding actions for this conversation’s attachments.',
    affectedContent:
      'Applies to images, videos, documents, audio, and other attachments shared in the chat.',
    bothParticipants:
      'Both participants share the active restriction state and see the same system update.',
    onSettingChange:
      'Posts an authoritative system message to the conversation timeline and updates Security Activity.',
    osLimitations:
      'Applies to supported Sparkle sharing interfaces and backend permission checks.',
    cannotGuarantee:
      'Cannot prevent someone from manually recreating, photographing, or capturing content outside Sparkle.',
  },
  'screenshot-protection': {
    id: 'screenshot-protection',
    title: 'Screenshot Protection',
    subtitle: 'Native Android capture protection & awareness',
    summary:
      'Screenshot Protection adds an extra layer of privacy to supported conversation screens and media-viewing experiences. When enabled, Sparkle uses the security capabilities provided by the device\'s operating system to restrict ordinary screenshots and screen recording where supported. On compatible Android screens, this may prevent screenshots through the system\'s standard capture mechanisms. Some operating systems may provide limited screenshot-event detection, allowing Sparkle to display a security notice when a capture is detected. However, screenshot prevention and detection depend on the device, operating-system version, application environment and available platform APIs. Sparkle cannot guarantee protection against external cameras, another device photographing the screen, modified operating systems or unsupported capture methods. This feature is intended to reduce casual copying and improve privacy, not to promise absolute protection against every form of content capture.',
    whatItDoes:
      'Applies Android FLAG_SECURE on supported conversation and media-viewer screens, plus best-effort web capture deterrence and OS screenshot detection where available.',
    whyItExists:
      'Helps discourage casual screenshotting of sensitive conversations and informs participants when reliable OS capture signals occur.',
    whenEnabled:
      'Supported Android screens block standard system screenshots and screen captures while inside the protected conversation, and remove the flag when leaving.',
    whenDisabled:
      'Standard operating-system screenshot behaviour is restored for the conversation.',
    affectedContent:
      'Protects the conversation timeline and protected media viewing screens while open.',
    bothParticipants:
      'Applies across both participants’ supported clients and posts a shared system update when toggled.',
    onSettingChange:
      'Enabling or disabling Screenshot Protection adds a Security Features & Message Control card in the timeline. Reliable OS screenshot detections appear separately under Security Activity.',
    osLimitations:
      'Android 14+ uses the official ScreenCaptureCallback API; older Android versions use best-effort MediaStore observation. Web browsers and iOS do not provide full screenshot prevention.',
    cannotGuarantee:
      'Cannot guarantee protection against external cameras, another phone photographing the screen, rooted/modified operating systems, or unsupported capture methods.',
  },
  'screen-recording-protection': {
    id: 'screen-recording-protection',
    title: 'Screen Recording Protection',
    subtitle: 'Restrict or obscure screen capture where supported',
    summary:
      'Helps protect conversation screens and media from ordinary screen recording on supported platforms. On compatible Android devices, FLAG_SECURE blanks protected surfaces during standard system screen recording.',
    whatItDoes:
      'Activates native window capture flags (`FLAG_SECURE` on Android) and web focus-blur deterrence when Screen Recording Protection is turned on.',
    whyItExists:
      'Prevents standard OS screen recorders and casting tools from capturing protected chat content on supported Android devices.',
    whenEnabled:
      'Protected Android views render black in standard system screen recordings and app-switcher previews.',
    whenDisabled:
      'Standard screen rendering in recordings and previews is permitted.',
    affectedContent:
      'Covers the active conversation view and protected media viewer.',
    bothParticipants:
      'Shared across both participants’ settings and synchronised in real time.',
    onSettingChange:
      'Persists a shared system message in the conversation timeline so both participants see the change.',
    osLimitations:
      'Hardware-level prevention relies on Android FLAG_SECURE. Desktop browsers, iOS, and modified clients do not expose identical screen-recording controls.',
    cannotGuarantee:
      'Cannot detect or prevent external cameras, capture cards, or modified operating systems.',
  },
  'content-protection': {
    id: 'content-protection',
    title: 'Content Protection',
    subtitle: 'Unified conversation privacy & redistribution lock',
    summary:
      'Content Protection brings Sparkle\'s supported conversation privacy controls together in one place. When enabled, it applies the selected restrictions to message forwarding, conversation exporting, media saving and sharing, and supported screenshot or screen-recording protections. Its purpose is to reduce the unauthorised redistribution of messages and attachments and to help participants maintain control over shared conversation content. Protection is applied through the relevant messaging, media and native device-security capabilities. Some protections depend on operating-system support, and no application can guarantee that another person will never manually copy, photograph or reproduce information they can view. You can review the individual controls to understand exactly which protections are active.',
    whatItDoes:
      'Coordinates forwarding restrictions, message export protection, media saving/sharing restrictions, and supported screenshot/screen-recording protections together, overriding individual permissive toggles while active.',
    whyItExists:
      'Gives participants a single high-assurance control to lock down redistribution in sensitive conversations without toggling five separate switches.',
    whenEnabled:
      'Server-side checks enforce forwarding, export, and media redistribution blocks across all Sparkle APIs and Socket.IO handlers, while supported Android screens enable FLAG_SECURE.',
    whenDisabled:
      'The unified lock is lifted and the conversation falls back to each individual Message Control and Conversation Security setting.',
    affectedContent:
      'Applies to all messages, images, videos, voice notes, documents, and conversation exports.',
    bothParticipants:
      'Both participants immediately see the active protection state and share the same enforcement rules.',
    onSettingChange:
      'Posts a clear Security Features & Message Control system message explaining whether Content Protection was enabled or disabled.',
    osLimitations:
      'Server-side forwarding, export, and Sparkle sharing restrictions are strictly enforced; screenshot and screen-recording prevention depend on OS support (Android FLAG_SECURE).',
    cannotGuarantee:
      'No software can guarantee that another person will never manually copy, transcribe, or photograph information they can see on their screen.',
  },
};
