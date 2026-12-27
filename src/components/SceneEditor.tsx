import { Plus, Trash2, Upload } from 'lucide-react';
import {
  CardItem,
  ListItem,
  ListStyle,
  MediaFit,
  MediaItem,
  MotionStyle,
  Scene,
  TextAnimation,
  TransitionType,
} from '../types';
import { createId, SCENE_TYPE_META, TRANSITION_LABELS } from '../presets';
import {
  ALL_TRANSITIONS,
  MOTION_STYLE_LABELS,
  TEXT_ANIMATION_LABELS,
} from '../engine/animations';
import { formatTime } from '../engine/easing';
import { TemplatePicker } from './TemplatePicker';

interface SceneEditorProps {
  scene: Scene;
  mediaItems: MediaItem[];
  onChange: (updated: Scene) => void;
  onOpenMediaTab: () => void;
}

const inputCls =
  'w-full rounded-md bg-[#0F1218] border border-[#2A303D] px-3 py-2 text-sm text-[#F3F6FA] placeholder-[#5B6678] focus:outline-none focus:border-[#3B82F6] transition-colors';
const labelCls = 'block text-xs font-medium text-[#94A0B4] mb-1.5';

export function SceneEditor({
  scene,
  mediaItems,
  onChange,
  onOpenMediaTab,
}: SceneEditorProps) {
  const meta = SCENE_TYPE_META[scene.type];
  const visualMedia = mediaItems.filter((m) => m.kind === 'image' || m.kind === 'video');
  const assignedMedia = scene.mediaId
    ? mediaItems.find((m) => m.id === scene.mediaId)
    : undefined;

  const updateBase = <K extends keyof Scene>(key: K, value: Scene[K]) => {
    onChange({ ...scene, [key]: value });
  };

  return (
    <div className="flex flex-col divide-y divide-[#222732]">
      {/* Scene Identity */}
      <div className="p-4 lg:p-5">
        <h2 className="text-base font-bold text-[#F3F6FA]">{meta.label}</h2>
        <p className="mt-1 text-xs text-[#8C98AB] leading-relaxed">{meta.description}</p>
      </div>

      {/* 10-Template Visual Picker */}
      <div className="p-4 lg:p-5">
        <TemplatePicker
          sceneType={scene.type}
          selectedId={scene.templateId || 1}
          onSelect={(templateId) => {
            if (scene.type === 'media') {
              onChange({
                ...scene,
                templateId,
                layout: templateId === 1 ? 'fullscreen' : 'framed',
              });
            } else {
              updateBase('templateId', templateId);
            }
          }}
        />
      </div>

      {/* Common timing & transition */}
      <div className="p-4 lg:p-5 space-y-4">
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label htmlFor="scene-duration" className="text-xs font-medium text-[#94A0B4]">
              Sahne Süresi
            </label>
            <span className="text-xs font-mono tabular-nums text-[#E2E8F0]">
              {scene.duration} sn
            </span>
          </div>
          <div className="flex items-center gap-3">
            <input
              id="scene-duration"
              type="range"
              min={2}
              max={30}
              step={1}
              value={scene.duration}
              onChange={(e) =>
                updateBase('duration', Math.max(2, Math.min(30, Number(e.target.value) || 2)))
              }
              className="studio-slider flex-1"
            />
            <input
              type="number"
              min={2}
              max={30}
              value={scene.duration}
              aria-label="Sahne süresi saniye"
              onChange={(e) =>
                updateBase('duration', Math.max(2, Math.min(30, Number(e.target.value) || 2)))
              }
              className="w-16 rounded-md bg-[#0F1218] border border-[#2A303D] px-2 py-1.5 text-xs font-mono tabular-nums text-center text-[#F3F6FA] focus:outline-none focus:border-[#3B82F6]"
            />
          </div>
        </div>

        <div>
          <label htmlFor="scene-transition" className={labelCls}>
            Sahne Geçiş Efekti (12+ Seçenek)
          </label>
          <select
            id="scene-transition"
            value={scene.transition}
            onChange={(e) => updateBase('transition', e.target.value as TransitionType)}
            className={inputCls}
          >
            {ALL_TRANSITIONS.map((tr) => (
              <option key={tr} value={tr}>
                {TRANSITION_LABELS[tr]}
              </option>
            ))}
          </select>
        </div>

        {scene.transition !== 'none' && (
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label htmlFor="scene-trans-dur" className="text-xs font-medium text-[#94A0B4]">
                Geçiş Süresi
              </label>
              <span className="text-xs font-mono tabular-nums text-[#E2E8F0]">
                {(scene.transitionDuration ?? 0.55).toFixed(2)} sn
              </span>
            </div>
            <input
              id="scene-trans-dur"
              type="range"
              min={0.2}
              max={1.2}
              step={0.05}
              value={scene.transitionDuration ?? 0.55}
              onChange={(e) =>
                updateBase('transitionDuration', Math.max(0.2, Math.min(1.2, Number(e.target.value))))
              }
              className="studio-slider w-full"
            />
          </div>
        )}

        <div>
          <span className={labelCls}>Hareket Tarzı</span>
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-md bg-[#0F1218] border border-[#252B36]">
            {(['smooth', 'bouncy', 'elastic', 'sharp'] as MotionStyle[]).map((ms) => (
              <button
                key={ms}
                type="button"
                onClick={() => updateBase('motionStyle', ms)}
                className={`py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                  (scene.motionStyle || 'smooth') === ms
                    ? 'bg-[#283142] text-[#F3F6FA]'
                    : 'text-[#8C98AB] hover:text-[#F3F6FA]'
                }`}
              >
                {MOTION_STYLE_LABELS[ms]}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label htmlFor="scene-text-anim" className={labelCls}>
            Metin Animasyonu
          </label>
          <select
            id="scene-text-anim"
            value={scene.textAnimation || 'normal'}
            onChange={(e) => updateBase('textAnimation', e.target.value as TextAnimation)}
            className={inputCls}
          >
            {(Object.keys(TEXT_ANIMATION_LABELS) as TextAnimation[]).map((ta) => (
              <option key={ta} value={ta}>
                {TEXT_ANIMATION_LABELS[ta]}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Main text fields */}
      <div className="p-4 lg:p-5 space-y-3.5">
        {scene.type === 'title' && (
          <div>
            <label htmlFor="scene-kicker" className={labelCls}>
              Üst Etiket (Opsiyonel)
            </label>
            <input
              id="scene-kicker"
              type="text"
              value={scene.kicker}
              onChange={(e) => onChange({ ...scene, kicker: e.target.value })}
              placeholder="Ör. Yeni Bölüm"
              className={inputCls}
            />
          </div>
        )}

        <div>
          <label htmlFor="scene-title" className={labelCls}>
            Başlık
          </label>
          <input
            id="scene-title"
            type="text"
            value={scene.title}
            onChange={(e) => updateBase('title', e.target.value)}
            placeholder="Sahne başlığını yazın"
            className={inputCls}
          />
        </div>

        <div>
          <label htmlFor="scene-subtitle" className={labelCls}>
            Alt Metin
          </label>
          <textarea
            id="scene-subtitle"
            rows={2}
            value={scene.subtitle}
            onChange={(e) => updateBase('subtitle', e.target.value)}
            placeholder="Kısa açıklama ekleyin"
            className={`${inputCls} resize-none`}
          />
        </div>
      </div>

      {/* Type-specific settings */}
      {scene.type === 'media' && (
        <div className="p-4 lg:p-5 space-y-4">
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label htmlFor="scene-media" className="text-xs font-medium text-[#94A0B4]">
                Atanan Görsel veya Video
              </label>
              <button
                type="button"
                onClick={onOpenMediaTab}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#60A5FA] hover:text-[#93C5FD] cursor-pointer"
              >
                <Upload className="w-3 h-3" />
                <span>Medya Yükle</span>
              </button>
            </div>
            {visualMedia.length === 0 ? (
              <button
                type="button"
                onClick={onOpenMediaTab}
                className="w-full py-4 px-3 rounded-md border border-dashed border-[#343C4C] text-xs text-[#8C98AB] hover:text-[#F3F6FA] hover:border-[#3B82F6] transition-colors cursor-pointer"
              >
                Henüz görsel veya video yüklenmedi. Medya eklemek için tıklayın.
              </button>
            ) : (
              <select
                id="scene-media"
                value={scene.mediaId || ''}
                onChange={(e) =>
                  onChange({ ...scene, mediaId: e.target.value || undefined })
                }
                className={inputCls}
              >
                <option value="">Medya seçilmedi</option>
                {visualMedia.map((m) => (
                  <option key={m.id} value={m.id}>
                    [{m.kind === 'video' ? 'Video' : 'Görsel'}] {m.name}
                    {m.duration ? ` (${formatTime(m.duration)})` : ''}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div>
            <span className={labelCls}>Çerçeveleme (Bozulma Yok)</span>
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-md bg-[#0F1218] border border-[#252B36]">
              {(
                [
                  { id: 'contain', label: 'Tamamını Sığdır' },
                  { id: 'cover', label: 'Alanı Doldur' },
                ] as { id: MediaFit; label: string }[]
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChange({ ...scene, fit: opt.id })}
                  className={`py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                    scene.fit === opt.id
                      ? 'bg-[#283142] text-[#F3F6FA]'
                      : 'text-[#8C98AB] hover:text-[#F3F6FA]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <label className="flex items-center justify-between gap-3 py-1 cursor-pointer">
            <span className="text-sm text-[#E2E8F0]">Üst / alt başlığı göster</span>
            <input
              type="checkbox"
              checked={scene.showCaption}
              onChange={(e) => onChange({ ...scene, showCaption: e.target.checked })}
              className="w-4 h-4 accent-[#3B82F6] cursor-pointer"
            />
          </label>

          {assignedMedia?.kind === 'video' && (
            <div className="space-y-3 pt-2 border-t border-[#222732]">
              <label className="flex items-center justify-between gap-3 cursor-pointer">
                <span className="text-sm text-[#E2E8F0]">Video klibi sessiz oynat</span>
                <input
                  type="checkbox"
                  checked={scene.muteVideo}
                  onChange={(e) => onChange({ ...scene, muteVideo: e.target.checked })}
                  className="w-4 h-4 accent-[#3B82F6] cursor-pointer"
                />
              </label>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="media-offset" className="text-xs font-medium text-[#94A0B4]">
                    Başlangıç Saniyesi
                  </label>
                  <span className="text-xs font-mono tabular-nums text-[#E2E8F0]">
                    {scene.mediaStartOffset.toFixed(1)} sn
                  </span>
                </div>
                <input
                  id="media-offset"
                  type="range"
                  min={0}
                  max={Math.max(0, (assignedMedia.duration ?? 30) - 0.5)}
                  step={0.5}
                  value={scene.mediaStartOffset}
                  onChange={(e) =>
                    onChange({ ...scene, mediaStartOffset: Number(e.target.value) })
                  }
                  className="studio-slider w-full"
                />
              </div>
            </div>
          )}

          <p className="text-xs text-[#6B7689] leading-relaxed">
            Yüklenen görsel ve videolar üzerine hiçbir renk filtresi, efekt veya yazı bindirilmez.
          </p>
        </div>
      )}

      {scene.type === 'cards' && (
        <div className="p-4 lg:p-5 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#94A0B4]">
              Kartlar ({scene.cards.length}/4)
            </span>
            {scene.cards.length < 4 && (
              <button
                type="button"
                onClick={() => {
                  const nextNum = String(scene.cards.length + 1).padStart(2, '0');
                  const newCard: CardItem = {
                    id: createId('card'),
                    label: nextNum,
                    title: 'Yeni Kart',
                    description: 'Bu alana kısa bilgi ekleyin.',
                  };
                  onChange({ ...scene, cards: [...scene.cards, newCard] });
                }}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#60A5FA] hover:text-[#93C5FD] cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Kart Ekle</span>
              </button>
            )}
          </div>

          <div className="space-y-3">
            {scene.cards.map((card, idx) => (
              <div
                key={card.id}
                className="pt-3 border-t border-[#222732] first:border-t-0 first:pt-0 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <input
                    type="text"
                    value={card.label}
                    onChange={(e) => {
                      const next = scene.cards.map((c) =>
                        c.id === card.id ? { ...c, label: e.target.value } : c
                      );
                      onChange({ ...scene, cards: next });
                    }}
                    placeholder="01"
                    aria-label={`${idx + 1}. kart etiketi`}
                    className="w-16 rounded bg-[#0F1218] border border-[#2A303D] px-2 py-1 text-xs font-mono text-[#60A5FA] focus:outline-none focus:border-[#3B82F6]"
                  />
                  {scene.cards.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        onChange({
                          ...scene,
                          cards: scene.cards.filter((c) => c.id !== card.id),
                        })
                      }
                      aria-label="Kartı sil"
                      className="text-[#8C98AB] hover:text-[#F87171] p-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <input
                  type="text"
                  value={card.title}
                  onChange={(e) => {
                    const next = scene.cards.map((c) =>
                      c.id === card.id ? { ...c, title: e.target.value } : c
                    );
                    onChange({ ...scene, cards: next });
                  }}
                  placeholder="Kart başlığı"
                  className={inputCls}
                />
                <textarea
                  rows={2}
                  value={card.description}
                  onChange={(e) => {
                    const next = scene.cards.map((c) =>
                      c.id === card.id ? { ...c, description: e.target.value } : c
                    );
                    onChange({ ...scene, cards: next });
                  }}
                  placeholder="Kart açıklaması"
                  className={`${inputCls} resize-none`}
                />
              </div>
            ))}
          </div>
        </div>
      )}

      {scene.type === 'list' && (
        <div className="p-4 lg:p-5 space-y-4">
          <div>
            <span className={labelCls}>Liste Görünümü</span>
            <div className="grid grid-cols-3 gap-1.5 p-1 rounded-md bg-[#0F1218] border border-[#252B36]">
              {(
                [
                  { id: 'numbered', label: 'Sıralı' },
                  { id: 'check', label: 'Onaylı' },
                  { id: 'comparison', label: 'Karşılaştır' },
                ] as { id: ListStyle; label: string }[]
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChange({ ...scene, style: opt.id })}
                  className={`py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                    scene.style === opt.id
                      ? 'bg-[#283142] text-[#F3F6FA]'
                      : 'text-[#8C98AB] hover:text-[#F3F6FA]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#94A0B4]">
                Maddeler ({scene.items.length}/5)
              </span>
              {scene.items.length < 5 && (
                <button
                  type="button"
                  onClick={() => {
                    const item: ListItem = {
                      id: createId('item'),
                      title: 'Yeni madde',
                      value: 'Not',
                    };
                    onChange({ ...scene, items: [...scene.items, item] });
                  }}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#60A5FA] hover:text-[#93C5FD] cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Madde Ekle</span>
                </button>
              )}
            </div>

            {scene.items.map((item, idx) => (
              <div key={item.id} className="flex items-center gap-2">
                <input
                  type="text"
                  value={item.title}
                  onChange={(e) => {
                    const next = scene.items.map((it) =>
                      it.id === item.id ? { ...it, title: e.target.value } : it
                    );
                    onChange({ ...scene, items: next });
                  }}
                  aria-label={`${idx + 1}. madde metni`}
                  placeholder="Madde metni"
                  className={`${inputCls} flex-1 min-w-0`}
                />
                <input
                  type="text"
                  value={item.value}
                  onChange={(e) => {
                    const next = scene.items.map((it) =>
                      it.id === item.id ? { ...it, value: e.target.value } : it
                    );
                    onChange({ ...scene, items: next });
                  }}
                  aria-label={`${idx + 1}. madde değeri`}
                  placeholder="Değer"
                  className="w-24 shrink-0 rounded-md bg-[#0F1218] border border-[#2A303D] px-2.5 py-2 text-xs font-mono text-[#60A5FA] placeholder-[#5B6678] focus:outline-none focus:border-[#3B82F6]"
                />
                {scene.items.length > 2 && (
                  <button
                    type="button"
                    onClick={() =>
                      onChange({
                        ...scene,
                        items: scene.items.filter((it) => it.id !== item.id),
                      })
                    }
                    aria-label="Maddeyi sil"
                    className="text-[#8C98AB] hover:text-[#F87171] p-1 shrink-0 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {scene.type === 'stat' && (
        <div className="p-4 lg:p-5 space-y-3.5">
          <div>
            <label htmlFor="stat-unit" className={labelCls}>
              Üst Etiket
            </label>
            <input
              id="stat-unit"
              type="text"
              value={scene.unitLabel}
              onChange={(e) => onChange({ ...scene, unitLabel: e.target.value })}
              placeholder="Ör. Başarı Oranı"
              className={inputCls}
            />
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div>
              <label htmlFor="stat-prefix" className={labelCls}>
                Ön Ek
              </label>
              <input
                id="stat-prefix"
                type="text"
                value={scene.prefix}
                onChange={(e) => onChange({ ...scene, prefix: e.target.value })}
                placeholder="%"
                className={`${inputCls} font-mono text-center`}
              />
            </div>
            <div>
              <label htmlFor="stat-value" className={labelCls}>
                Sayı
              </label>
              <input
                id="stat-value"
                type="number"
                step="any"
                value={scene.value}
                onChange={(e) =>
                  onChange({ ...scene, value: Number(e.target.value) || 0 })
                }
                className={`${inputCls} font-mono text-center tabular-nums`}
              />
            </div>
            <div>
              <label htmlFor="stat-suffix" className={labelCls}>
                Son Ek
              </label>
              <input
                id="stat-suffix"
                type="text"
                value={scene.suffix}
                onChange={(e) => onChange({ ...scene, suffix: e.target.value })}
                placeholder="+"
                className={`${inputCls} font-mono text-center`}
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label htmlFor="stat-bar" className="text-xs font-medium text-[#94A0B4]">
                İlerleme Göstergesi
              </label>
              <span className="text-xs font-mono tabular-nums text-[#E2E8F0]">
                %{scene.barProgress}
              </span>
            </div>
            <input
              id="stat-bar"
              type="range"
              min={0}
              max={100}
              value={scene.barProgress}
              onChange={(e) =>
                onChange({ ...scene, barProgress: Number(e.target.value) })
              }
              className="studio-slider w-full"
            />
          </div>

          <label className="flex items-center justify-between gap-3 cursor-pointer">
            <span className="text-sm text-[#E2E8F0]">Dairesel halka göster</span>
            <input
              type="checkbox"
              checked={scene.showBar}
              onChange={(e) => onChange({ ...scene, showBar: e.target.checked })}
              className="w-4 h-4 accent-[#3B82F6] cursor-pointer"
            />
          </label>
        </div>
      )}

      {scene.type === 'cta' && (
        <div className="p-4 lg:p-5 space-y-3.5">
          <div>
            <label htmlFor="cta-channel" className={labelCls}>
              Kanal / Marka Adı
            </label>
            <input
              id="cta-channel"
              type="text"
              value={scene.channelName}
              onChange={(e) => onChange({ ...scene, channelName: e.target.value })}
              className={inputCls}
            />
          </div>
          <div>
            <label htmlFor="cta-handle" className={labelCls}>
              Kullanıcı Adı / Bağlantı
            </label>
            <input
              id="cta-handle"
              type="text"
              value={scene.handle}
              onChange={(e) => onChange({ ...scene, handle: e.target.value })}
              className={`${inputCls} font-mono`}
            />
          </div>
          <div>
            <label htmlFor="cta-btn" className={labelCls}>
              Çağrı Düğmesi Metni
            </label>
            <input
              id="cta-btn"
              type="text"
              value={scene.buttonText}
              onChange={(e) => onChange({ ...scene, buttonText: e.target.value })}
              placeholder="Abone Ol"
              className={inputCls}
            />
          </div>
        </div>
      )}
    </div>
  );
}
