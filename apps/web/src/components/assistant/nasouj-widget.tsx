'use client';
import { type ChangeEvent, type FormEvent, useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { FileText, Mic, Paperclip, Send, Square, X } from 'lucide-react';
import {
  nasoujCopy,
  nasoujReply,
  nasoujTopics,
  type NasoujLocale,
  type NasoujRole,
} from './nasouj-demo-replies';
import {
  assistantUploadMimes,
  type AssistantAction,
  type AssistantChat,
  type AssistantUploadView,
} from '@nasj/contracts';
import {
  streamAssistant,
  uploadAssistantFile,
  type AssistantActivity,
  type UploadProblem,
} from '@/lib/assistant-stream';
import {
  startRecording,
  transcribeVoice,
  voiceSupported,
  type VoiceProblem,
} from '@/lib/voice-recorder';
import { NasoujActionCard } from './nasouj-action-card';
import { nasoujArt } from './nasouj-assets';

type Message = {
  id: number;
  from: 'user' | 'nasouj';
  text: string;
  complete?: boolean;
  guide?: boolean;
  file?: string;
  image?: string; // a gift idea Nasouj drew: one of the user's uploads (24 hours)
  actions?: AssistantAction[]; // agent mode proposals, each confirmed by the user
};

const locales: { id: NasoujLocale; label: string; name: string }[] = [
  { id: 'en', label: 'EN', name: 'English' },
  { id: 'fr', label: 'FR', name: 'Français' },
  { id: 'ar', label: 'ع', name: 'العربية' },
];
const supportLabel: Record<NasoujLocale, string> = {
  en: 'Talk to a person',
  fr: 'Parler à une personne',
  ar: 'التحدث إلى شخص',
};
const errorCopy: Record<NasoujLocale, string> = {
  en: 'Nasouj could not complete this reply. Please try again or contact support.',
  fr: 'Nasouj ne peut pas terminer cette réponse. Réessayez ou contactez le support.',
  ar: 'تعذر على نسوج إكمال الرد. يرجى المحاولة مجددا أو التواصل مع الدعم.',
};
// Short label in the typing bubble while Nasouj reads the user's own data or file.
const toolCopy: Record<NasoujLocale, Record<AssistantActivity, string>> = {
  en: {
    search_products: 'Searching the catalog…',
    get_my_cart: 'Checking your cart…',
    list_my_orders: 'Checking your orders…',
    get_order: 'Checking this order…',
    list_my_notifications: 'Checking your notifications…',
    draw_gift_idea: 'Drawing a gift idea…',
    propose_cart_quantity: 'Preparing a proposal…',
    propose_cancel_order: 'Preparing a proposal…',
    propose_custom_request: 'Preparing a proposal…',
    get_my_work: 'Checking what is waiting for you…',
    list_my_products: 'Checking your products…',
    get_artisanes_summary: 'Checking your artisanes…',
    list_payments_to_check: 'Checking payments…',
    list_products_to_review: 'Checking products to review…',
    list_organizations_to_review: 'Checking organizations to review…',
    get_my_artisane_work: 'Looking at your work…',
    reading: 'Reading your file…',
  },
  fr: {
    search_products: 'Recherche dans le catalogue…',
    get_my_cart: 'Lecture de votre panier…',
    list_my_orders: 'Lecture de vos commandes…',
    get_order: 'Lecture de cette commande…',
    list_my_notifications: 'Lecture de vos notifications…',
    draw_gift_idea: 'Dessin d’une idée de cadeau…',
    propose_cart_quantity: 'Préparation d’une proposition…',
    propose_cancel_order: 'Préparation d’une proposition…',
    propose_custom_request: 'Préparation d’une proposition…',
    get_my_work: 'Vérification de ce qui vous attend…',
    list_my_products: 'Lecture de vos produits…',
    get_artisanes_summary: 'Lecture de vos artisanes…',
    list_payments_to_check: 'Lecture des paiements…',
    list_products_to_review: 'Lecture des produits à valider…',
    list_organizations_to_review: 'Lecture des organisations à valider…',
    get_my_artisane_work: 'Lecture de votre travail…',
    reading: 'Lecture de votre fichier…',
  },
  ar: {
    search_products: 'نبحث في الكتالوغ…',
    get_my_cart: 'نثبت في السلة متاعك…',
    list_my_orders: 'نثبت في الطلبيات متاعك…',
    get_order: 'نثبت في الطلبية هاذي…',
    list_my_notifications: 'نثبت في الإشعارات متاعك…',
    draw_gift_idea: 'نرسم فكرة هدية…',
    propose_cart_quantity: 'نحضّر اقتراح…',
    propose_cancel_order: 'نحضّر اقتراح…',
    propose_custom_request: 'نحضّر اقتراح…',
    get_my_work: 'نثبت شنوة يستنى فيك…',
    list_my_products: 'نثبت في المنتوجات متاعك…',
    get_artisanes_summary: 'نثبت في الحرفيات متاعك…',
    list_payments_to_check: 'نثبت في الخلاص…',
    list_products_to_review: 'نثبت في المنتوجات اللي تستنى المراجعة…',
    list_organizations_to_review: 'نثبت في الجمعيات والشركات اللي تستنى…',
    get_my_artisane_work: 'نثبت في الخدمة متاعك…',
    reading: 'نقرا في الملف متاعك…',
  },
};
// Shown under every image Nasouj draws: it is an idea, never a product photo or a promise.
const ideaCopy = {
  en: {
    label: 'AI concept image, not a product photo',
    use: 'Use it for a custom request',
  },
  fr: {
    label: 'Image conceptuelle générée par IA, pas une photo de produit',
    use: 'L’utiliser pour une demande sur mesure',
  },
  ar: {
    label: 'صورة تخيّلية بالذكاء الاصطناعي، موش صورة منتج',
    use: 'استعملها في طلب خاص',
  },
} satisfies Record<NasoujLocale, Record<string, string>>;
const fileCopy = {
  en: {
    attach: 'Attach a photo or PDF',
    remove: 'Remove file',
    uploading: 'Uploading…',
    ask: 'What is in this file?',
    problems: {
      FILE_TOO_LARGE: 'Choose a file no larger than 4 MB.',
      FILE_TYPE_REJECTED: 'Attach a PNG, JPEG or WebP photo, or a PDF.',
      UPLOAD_FAILED: 'This file could not be sent. Please try again.',
    },
  },
  fr: {
    attach: 'Joindre une photo ou un PDF',
    remove: 'Retirer le fichier',
    uploading: 'Envoi…',
    ask: 'Que contient ce fichier ?',
    problems: {
      FILE_TOO_LARGE: 'Choisissez un fichier de 4 Mo maximum.',
      FILE_TYPE_REJECTED: 'Joignez une photo PNG, JPEG ou WebP, ou un PDF.',
      UPLOAD_FAILED: "Ce fichier n'a pas pu être envoyé. Réessayez.",
    },
  },
  ar: {
    attach: 'زيد تصويرة ولا PDF',
    remove: 'نحّي الملف',
    uploading: 'قاعد يتبعث…',
    ask: 'شنوّة فما في الملف هذا؟',
    problems: {
      FILE_TOO_LARGE: 'اختار ملف ما يفوتش 4 ميغا.',
      FILE_TYPE_REJECTED: 'زيد تصويرة PNG ولا JPEG ولا WebP، ولا ملف PDF.',
      UPLOAD_FAILED: 'ما نجمناش نبعثو الملف. عاود جرّب.',
    },
  },
} satisfies Record<
  NasoujLocale,
  { problems: Record<UploadProblem, string> } & Record<string, unknown>
>;
const MAX_RECORDING_SECONDS = 30;
const voiceCopy = {
  en: {
    start: 'Speak your question',
    stop: 'Stop recording',
    recording: 'Listening…',
    working: 'Writing what you said…',
    problems: {
      MIC_BLOCKED: 'The microphone is blocked. Allow it in your browser, or type instead.',
      NOT_HEARD: 'Nasouj could not hear that. Try again closer to the microphone, or type.',
      VOICE_UNAVAILABLE: 'Voice input is not available right now. Please type your question.',
      VOICE_LIMIT: 'Too many recordings for now. Please type your question.',
    },
  },
  fr: {
    start: 'Dicter votre question',
    stop: "Arrêter l'enregistrement",
    recording: 'Écoute…',
    working: 'Transcription…',
    problems: {
      MIC_BLOCKED: 'Le micro est bloqué. Autorisez-le dans le navigateur, ou écrivez.',
      NOT_HEARD: "Nasouj n'a pas bien entendu. Réessayez plus près du micro, ou écrivez.",
      VOICE_UNAVAILABLE: "La dictée n'est pas disponible pour le moment. Écrivez votre question.",
      VOICE_LIMIT: "Trop d'enregistrements pour le moment. Écrivez votre question.",
    },
  },
  ar: {
    start: 'احكي سؤالك',
    stop: 'وقّف التسجيل',
    recording: 'نسمع فيك…',
    working: 'نكتب في اللي قلتو…',
    problems: {
      MIC_BLOCKED: 'الميكرو مسكّر. حلّو في الـ navigateur، ولا اكتب.',
      NOT_HEARD: 'نسوج ما سمعش مليح. عاود قرّب للميكرو، ولا اكتب.',
      VOICE_UNAVAILABLE: 'الصوت موش متوفر توّا. اكتب سؤالك.',
      VOICE_LIMIT: 'برشا تسجيلات توّا. اكتب سؤالك.',
    },
  },
} satisfies Record<
  NasoujLocale,
  { problems: Record<VoiceProblem, string> } & Record<string, unknown>
>;
const feedbackCopy = {
  en: { note: 'Feedback stays in this session', helpful: 'Helpful', unhelpful: 'Unhelpful' },
  fr: { note: 'Avis conservé pour cette session', helpful: 'Utile', unhelpful: 'Inutile' },
  ar: { note: 'يبقى التقييم في هذه الجلسة', helpful: 'مفيد', unhelpful: 'غير مفيد' },
};
const guideCopy = { en: 'Built-in guide', fr: 'Guide intégré', ar: 'دليل مدمج' };
const incompleteCopy = { en: 'Incomplete reply', fr: 'Réponse incomplète', ar: 'رد غير مكتمل' };
const clearCopy = { en: 'Clear conversation', fr: 'Effacer la conversation', ar: 'مسح المحادثة' };

export function NasoujWidget({ role }: { role: NasoujRole }) {
  const [open, setOpen] = useState(false);
  // Women artisans read Arabic first; everyone else starts in English and can switch.
  const [locale, setLocale] = useState<NasoujLocale>(role === 'artisane' ? 'ar' : 'en');
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  const [state, setState] = useState<'idle' | 'thinking' | 'answering'>('idle');
  const [tool, setTool] = useState<AssistantActivity | null>(null);
  const [file, setFile] = useState<AssistantUploadView | null>(null);
  const [uploading, setUploading] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const [voice, setVoice] = useState<'idle' | 'recording' | 'working'>('idle');
  const [seconds, setSeconds] = useState(0);
  const [canSpeak, setCanSpeak] = useState(false);
  const recording = useRef<Awaited<ReturnType<typeof startRecording>> | null>(null);
  const nextId = useRef(1);
  const active = useRef<AbortController | null>(null);
  const history = useRef<AssistantChat['messages']>([]);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState<Record<number, string>>({});
  const log = useRef<HTMLDivElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(
    () => () => {
      active.current?.abort();
      recording.current?.cancel();
    },
    [],
  );
  useEffect(() => setCanSpeak(voiceSupported()), []);
  // Count the seconds while recording and stop at the limit.
  useEffect(() => {
    if (voice !== 'recording') return;
    const started = Date.now();
    setSeconds(0);
    const timer = setInterval(() => {
      const elapsed = Math.floor((Date.now() - started) / 1000);
      setSeconds(elapsed);
      if (elapsed >= MAX_RECORDING_SECONDS) void stopVoice();
    }, 250);
    return () => clearInterval(timer);
  }, [voice]);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  });
  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);

  function cancel() {
    active.current?.abort();
    active.current = null;
    setState('idle');
  }
  async function startVoice() {
    if (voice !== 'idle' || state !== 'idle') return;
    setError('');
    try {
      recording.current = await startRecording();
      setVoice('recording');
    } catch {
      setError(voiceCopy[locale].problems.MIC_BLOCKED);
    }
  }
  async function stopVoice() {
    const current = recording.current;
    if (!current) return;
    recording.current = null;
    setVoice('working');
    try {
      const result = await transcribeVoice(await current.stop(), locale);
      if ('problem' in result) setError(voiceCopy[locale].problems[result.problem]);
      // The user reads and fixes the text before sending: nothing is sent automatically.
      else setDraft((d) => `${d.trim() ? `${d.trim()} ` : ''}${result.text}`.slice(0, 500));
    } catch {
      setError(voiceCopy[locale].problems.NOT_HEARD);
    } finally {
      setVoice('idle');
      input.current?.focus();
    }
  }
  function close() {
    recording.current?.cancel();
    recording.current = null;
    setVoice('idle');
    cancel();
    setOpen(false);
    requestAnimationFrame(() => launcher.current?.focus());
  }
  function clear() {
    cancel();
    history.current = [];
    setFile(null);
    setMessages([]);
    setFeedback({});
    setError('');
    input.current?.focus();
  }
  async function ask(question: string) {
    const attached = file;
    const text = question.trim() || (attached ? fileCopy[locale].ask : '');
    if (!text || active.current || uploading) return;
    setFile(null);
    const controller = new AbortController();
    active.current = controller;
    setDraft('');
    setError('');
    const userId = nextId.current++;
    const id = nextId.current++;
    setMessages((current) => [
      ...current,
      { id: userId, from: 'user', text, file: attached?.filename },
      { id, from: 'nasouj', text: '', complete: false },
    ]);
    setState('thinking');
    setTool(null);
    // Only successful turns enter context; discarded/failed partial replies remain display-only.
    let context = history.current.slice(-8);
    while (context.reduce((n, m) => n + m.content.length, 0) + text.length > 16000)
      context = context.slice(2);
    const request: AssistantChat = {
      language: locale,
      messages: [...context, { role: 'user', content: text }],
      ...(attached ? { attachments: [{ id: attached.id }] } : {}),
    };
    let answer = '';
    let drawn = '';
    try {
      await streamAssistant(
        request,
        controller.signal,
        (delta) => {
          if (active.current !== controller) return;
          answer += delta;
          setState('answering');
          setMessages((current) => current.map((m) => (m.id === id ? { ...m, text: answer } : m)));
        },
        (name) => {
          if (active.current === controller) setTool(name);
        },
        (image) => {
          if (active.current !== controller) return;
          drawn = image;
          setMessages((current) => current.map((m) => (m.id === id ? { ...m, image } : m)));
        },
        (action) => {
          if (active.current !== controller) return;
          setMessages((current) =>
            current.map((m) =>
              m.id === id ? { ...m, actions: [...(m.actions ?? []), action] } : m,
            ),
          );
        },
      );
      if (active.current === controller) {
        setMessages((current) => current.map((m) => (m.id === id ? { ...m, complete: true } : m)));
        // The file is read for this turn only; later turns keep just the conversation text.
        // A drawn picture stays usable in later turns ("order it"): Nasouj reads its id from
        // this line. The website only accepts the buyer's own image, whatever the id.
        const note = drawn ? `\n[gift idea image: ${drawn}]` : '';
        history.current = [
          ...request.messages,
          { role: 'assistant', content: answer.slice(0, 2000 - note.length) + note },
        ];
      }
    } catch (cause) {
      if (!controller.signal.aborted && active.current === controller) {
        if (cause instanceof Error && cause.message === 'ASSISTANT_GUIDE_FALLBACK') {
          const guide = nasoujReply(role, locale, text);
          setMessages((current) =>
            current.map((m) =>
              m.id === id ? { ...m, text: guide, complete: true, guide: true } : m,
            ),
          );
        } else {
          setError(errorCopy[locale]);
        }
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        setState('idle');
        setTool(null);
      }
    }
  }
  async function attach(event: ChangeEvent<HTMLInputElement>) {
    const chosen = event.target.files?.[0];
    event.target.value = '';
    if (!chosen || uploading) return;
    setError('');
    setUploading(true);
    try {
      const result = await uploadAssistantFile(chosen);
      if ('problem' in result) setError(fileCopy[locale].problems[result.problem]);
      else setFile(result);
    } finally {
      setUploading(false);
      input.current?.focus();
    }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    ask(draft);
  }

  if (!open)
    return (
      <button
        ref={launcher}
        type="button"
        className="nasouj-launcher"
        onClick={() => setOpen(true)}
        aria-label="Open Nasouj assistant"
      >
        <Image src={nasoujArt.poses.wave} alt="" width={72} height={97} />
        <span>Nasouj</span>
      </button>
    );

  const dir = locale === 'ar' ? 'rtl' : 'ltr';
  return (
    <section
      className="nasouj-panel"
      aria-label="Nasouj assistant"
      onKeyDown={(event) => {
        if (event.key === 'Escape') close();
      }}
    >
      <header className="nasouj-panel-header">
        <Image src={nasoujArt.avatar} alt="" width={40} height={40} />
        <div className="nasouj-panel-title">
          <strong>Nasouj</strong>
          <span>{nasoujCopy.preview[locale]}</span>
        </div>
        <fieldset className="nasouj-locales">
          <legend className="sr-only">Language</legend>
          {locales.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-label={item.name}
              aria-pressed={locale === item.id}
              onClick={() => setLocale(item.id)}
            >
              {item.label}
            </button>
          ))}
        </fieldset>
        <button
          type="button"
          className="nasouj-close"
          onClick={close}
          aria-label={nasoujCopy.close[locale]}
        >
          <X aria-hidden="true" size={18} />
        </button>
      </header>
      <button className="nasouj-clear" type="button" onClick={clear}>
        {clearCopy[locale]}
      </button>
      <div className="nasouj-log" ref={log} role="log" aria-live="polite" dir={dir} lang={locale}>
        <div className="nasouj-welcome">
          <Image
            src={state === 'thinking' ? nasoujArt.poses.thinking : nasoujArt.poses.wave}
            alt=""
            width={72}
            height={97}
          />
          <p className="nasouj-bubble nasouj-from-nasouj">{nasoujCopy.greeting[locale]}</p>
        </div>
        {messages.map((message) => (
          <div key={message.id} className="nasouj-message">
            {(message.text || !message.image) && (
              <p className={`nasouj-bubble nasouj-from-${message.from}`}>{message.text}</p>
            )}
            {message.image && (
              <figure className="nasouj-idea" dir={dir} lang={locale}>
                <Image
                  src={`/api/v1/assistant/uploads/${message.image}`}
                  alt={ideaCopy[locale].label}
                  width={240}
                  height={240}
                  unoptimized
                />
                <figcaption>{ideaCopy[locale].label}</figcaption>
                <Link href={`/custom-request?idea=${message.image}`}>{ideaCopy[locale].use}</Link>
              </figure>
            )}
            {message.actions?.map((action) => (
              <NasoujActionCard key={JSON.stringify(action)} action={action} locale={locale} />
            ))}
            {message.file && (
              <small className="nasouj-file-note" dir="auto">
                <FileText aria-hidden="true" size={14} />
                {message.file}
              </small>
            )}
            {message.guide && <small>{guideCopy[locale]}</small>}
            {message.complete === false && state === 'idle' && (
              <small>{incompleteCopy[locale]}</small>
            )}
            {message.from === 'nasouj' && message.complete && state === 'idle' && (
              <fieldset className="nasouj-feedback">
                <legend>{feedbackCopy[locale].note}</legend>
                {[feedbackCopy[locale].helpful, feedbackCopy[locale].unhelpful].map((label) => (
                  <button
                    key={label}
                    className="nasouj-feedback-choice"
                    type="button"
                    aria-pressed={feedback[message.id] === label}
                    onClick={() => setFeedback((current) => ({ ...current, [message.id]: label }))}
                  >
                    {label}
                  </button>
                ))}
              </fieldset>
            )}
          </div>
        ))}
        {state === 'thinking' && (
          <p className="nasouj-bubble nasouj-from-nasouj nasouj-typing">
            <i />
            <i />
            <i />
            {tool ? (
              <span className="nasouj-status" role="status" dir={dir} lang={locale}>
                {toolCopy[locale][tool]}
              </span>
            ) : (
              <span className="sr-only">Nasouj is typing</span>
            )}
          </p>
        )}
      </div>
      {error && (
        <p className="nasouj-error" role="alert" dir={dir} lang={locale}>
          {error}
        </p>
      )}
      <div className="nasouj-suggestions" dir={dir} lang={locale}>
        {nasoujTopics[role].map((topic) => (
          <button
            key={topic.question.en}
            type="button"
            disabled={state !== 'idle'}
            onClick={() => ask(topic.question[locale])}
          >
            {topic.question[locale]}
          </button>
        ))}
      </div>
      {(file || uploading) && (
        <div className="nasouj-file" dir={dir} lang={locale}>
          <FileText aria-hidden="true" size={16} />
          <span dir="auto">{file ? file.filename : fileCopy[locale].uploading}</span>
          {file && (
            <button
              type="button"
              className="nasouj-file-remove"
              onClick={() => setFile(null)}
              aria-label={fileCopy[locale].remove}
            >
              <X aria-hidden="true" size={14} />
            </button>
          )}
        </div>
      )}
      {voice !== 'idle' && (
        <div className="nasouj-file" dir={dir} lang={locale} role="status">
          <Mic aria-hidden="true" size={16} className="nasouj-mic-live" />
          <span>
            {voice === 'recording'
              ? `${voiceCopy[locale].recording} 0:${String(seconds).padStart(2, '0')} / 0:${MAX_RECORDING_SECONDS}`
              : voiceCopy[locale].working}
          </span>
        </div>
      )}
      <form className="nasouj-form" onSubmit={submit} dir={dir} lang={locale}>
        <input
          ref={picker}
          type="file"
          hidden
          accept={assistantUploadMimes.join(',')}
          onChange={attach}
          aria-hidden="true"
          tabIndex={-1}
        />
        <button
          type="button"
          className="nasouj-attach"
          disabled={state !== 'idle' || uploading}
          onClick={() => picker.current?.click()}
          aria-label={fileCopy[locale].attach}
          title={fileCopy[locale].attach}
        >
          <Paperclip aria-hidden="true" size={18} />
        </button>
        {canSpeak && (
          <button
            type="button"
            className="nasouj-attach"
            disabled={state !== 'idle' || uploading || voice === 'working'}
            aria-pressed={voice === 'recording'}
            onClick={() => (voice === 'recording' ? stopVoice() : startVoice())}
            aria-label={voice === 'recording' ? voiceCopy[locale].stop : voiceCopy[locale].start}
            title={voice === 'recording' ? voiceCopy[locale].stop : voiceCopy[locale].start}
          >
            {voice === 'recording' ? (
              <Square aria-hidden="true" size={16} />
            ) : (
              <Mic aria-hidden="true" size={18} />
            )}
          </button>
        )}
        <input
          ref={input}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder={nasoujCopy.placeholder[locale]}
          aria-label={nasoujCopy.placeholder[locale]}
          maxLength={500}
          dir="auto"
        />
        <button
          type="submit"
          disabled={(!draft.trim() && !file) || state !== 'idle' || uploading || voice !== 'idle'}
          aria-label={nasoujCopy.send[locale]}
        >
          <Send aria-hidden="true" size={18} />
        </button>
      </form>
      <Link className="nasouj-support" href="/support/cases" dir={dir} lang={locale}>
        {supportLabel[locale]}
      </Link>
    </section>
  );
}
