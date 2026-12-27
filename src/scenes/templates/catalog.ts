import { SceneType } from '../../types';

export interface TemplateMeta {
  id: number;
  name: string;
  shortDesc: string;
}

export const TEMPLATE_CATALOG: Record<SceneType, TemplateMeta[]> = {
  title: [
    { id: 1, name: 'Kinetik Patlama', shortDesc: 'Merkezden açılan çizgiler ve vuruşlu başlık' },
    { id: 2, name: 'Daktilo + İmleç', shortDesc: 'Harf harf yazılan metin ve yanıp sönen imleç' },
    { id: 3, name: 'Çapraz Şerit Bant', shortDesc: 'Açılı geometrik bantlar üzerinde başlık' },
    { id: 4, name: 'Bölünmüş Perde', shortDesc: 'İki yana açılan perde panelleri' },
    { id: 5, name: 'Dev Arka Tipografi', shortDesc: 'Arkada kayan kontur yazı ve net başlık' },
    { id: 6, name: 'Rozetli Sinematik', shortDesc: 'Üst rozet ve geniş sinema çizgileri' },
    { id: 7, name: 'Çerçeve Çizimi', shortDesc: 'Başlık etrafında çizilen dikdörtgen çerçeve' },
    { id: 8, name: 'Kayan Satır Yığını', shortDesc: 'Ters yönlerden kayan yığılmış satırlar' },
    { id: 9, name: 'Minimal Odak Daire', shortDesc: 'Genişleyen ince halkalar ve sade odak' },
    { id: 10, name: 'Aksiyon Başlığı', shortDesc: 'Eğimli dinamik bloklar ve hızlı giriş' },
  ],
  media: [
    { id: 1, name: 'Tam Ekran', shortDesc: 'Bozulmadan tam ekran orijinal medya' },
    { id: 2, name: 'Yuvarlak Kart', shortDesc: 'Gölgeli şık çerçeveli medya kartı' },
    { id: 3, name: 'Yatay Bölünmüş', shortDesc: 'Medya ve metin alanı ikiye ayrılmış' },
    { id: 4, name: 'Telefon Çerçevesi', shortDesc: 'Akıllı telefon kasasında orijinal medya' },
    { id: 5, name: 'Monitör Çerçevesi', shortDesc: 'Masaüstü ekran kasasında medya' },
    { id: 6, name: 'Polaroid Masası', shortDesc: 'Açılı fotoğraf baskısı görünümü' },
    { id: 7, name: 'Çapraz Pencere', shortDesc: 'Açılı pencere içinde canlı orijinal video' },
    { id: 8, name: 'Haber Bandı', shortDesc: 'Üst başlık ve alt yayın şeridi' },
    { id: 9, name: 'Yan Yana Alan', shortDesc: 'Büyük medya ve başlık rozeti sütunu' },
    { id: 10, name: 'Alt Yazı Bandı', shortDesc: 'Geniş medya altında sade bilgi şeridi' },
  ],
  cards: [
    { id: 1, name: 'Klasör Düşüşü', shortDesc: 'Klasör içine sırayla düşen kartlar' },
    { id: 2, name: 'Yelpaze Açılış', shortDesc: 'Açılı olarak yelpaze gibi yayılan kartlar' },
    { id: 3, name: 'Yatay Karusel', shortDesc: 'Yatay rayda kayarak odaklanan kartlar' },
    { id: 4, name: '2×2 Izgara', shortDesc: 'Merkezden büyüyen 4’lü grid düzeni' },
    { id: 5, name: 'Merdiven Dizilimi', shortDesc: 'Yukarıdan aşağı çapraz kademe girişi' },
    { id: 6, name: 'Tek-Tek Odak', shortDesc: 'Sırayla öne büyüyen vurgu kartları' },
    { id: 7, name: 'Karşılaştırma (A/B)', shortDesc: 'İkili A vs B vurgu düzeni' },
    { id: 8, name: 'Yörünge Dizilimi', shortDesc: 'Merkez başlık çevresinde dönen kartlar' },
    { id: 9, name: 'Zaman Akışı', shortDesc: 'Çizgi omurgaya bağlı bilgi kutuları' },
    { id: 10, name: 'Yığılan Deste', shortDesc: 'Üst üste binen derinlikli kart destesi' },
  ],
  list: [
    { id: 1, name: 'Büyük Sıralama', shortDesc: 'İri 1-2-3 rakamlarıyla güçlü liste' },
    { id: 2, name: 'Kontrol Listesi', shortDesc: 'Çizilerek tamamlanan onay işaretleri' },
    { id: 3, name: 'Dikey Çizelge', shortDesc: 'İlerleyen dikey çizgi ve durak noktaları' },
    { id: 4, name: 'Dönüşümlü Satır', shortDesc: 'Sağ ve soldan dönüşümlü gelen satırlar' },
    { id: 5, name: 'Etiket Bulutu', shortDesc: 'Dengeli kapsül/etiket yerleşimi' },
    { id: 6, name: 'İlerleme Çubuklu', shortDesc: 'Dolum çubuğuyla desteklenen liste' },
    { id: 7, name: 'İkonlu Tablo', shortDesc: 'Geometrik simgeli düzenli özellik tablosu' },
    { id: 8, name: 'Merdiven Adımlar', shortDesc: 'Yükselen basamak bloklarında adımlar' },
    { id: 9, name: 'Top-5 Şeritleri', shortDesc: 'Yüksek kontrastlı sıralama şeritleri' },
    { id: 10, name: 'Karşılaştırma', shortDesc: 'İki sütunlu sade veri matrisi' },
  ],
  stat: [
    { id: 1, name: 'Dönen Sayaç', shortDesc: 'Dikey çark gibi hızla dönen dev sayı' },
    { id: 2, name: 'Yüzde Halkası', shortDesc: 'Dairesel ilerleme halkası ve sayaç' },
    { id: 3, name: 'Sütun Grafik', shortDesc: 'Yükselen sütun grafik ve vurgu sütunu' },
    { id: 4, name: 'Yatay Bar Yarışı', shortDesc: 'Yarışarak dolan yatay çubuklar' },
    { id: 5, name: 'Önce / Sonra', shortDesc: 'İki sayının yan yana karşılaştırması' },
    { id: 6, name: 'Rekor Rozeti', shortDesc: 'Geometrik madalya/puan rozeti' },
    { id: 7, name: 'Geri Sayım', shortDesc: 'Dilimli zaman kadranı ve rakam' },
    { id: 8, name: '3’lü KPI Kutusu', shortDesc: 'Ana değerle birlikte 3 metrik kutusu' },
    { id: 9, name: 'Kilometre Taşı', shortDesc: 'Çizgi üzerinde ilerleyen hedef göstergesi' },
    { id: 10, name: 'Yükselme Oku', shortDesc: 'Çizilen artış grafiği ve ok ucu' },
  ],
  cta: [
    { id: 1, name: 'Abone Ol Kartı', shortDesc: 'Abone ol ve beğen simgeli sade kart' },
    { id: 2, name: 'Sonraki Video', shortDesc: '2 boş video penceresi ve kanal dairesi' },
    { id: 3, name: 'Büyük Kanal Adı', shortDesc: 'İki yana açılan çizgilerle merkez isim' },
    { id: 4, name: 'Vurgu Halkası', shortDesc: 'Dalgalanan konsantrik odak halkaları' },
    { id: 5, name: 'İnen Teşekkür', shortDesc: 'Üstten inen kapanış bandı ve buton' },
    { id: 6, name: 'Bölünmüş Kapanış', shortDesc: 'Sol yazı/buton, sağ büyük simge' },
    { id: 7, name: 'Kayan Bant', shortDesc: 'Arkada akan teşekkür metni şeridi' },
    { id: 8, name: 'Minimal Monogram', shortDesc: 'Harf odaklı sade kapanış karesi' },
    { id: 9, name: 'Çekilen Çerçeve', shortDesc: 'İçe daralan sinematik kapanış çerçevesi' },
    { id: 10, name: 'Yorum Çağrısı', shortDesc: 'Soru/yorum balonlu etkileşim kartı' },
  ],
};

export function getTemplateMeta(type: SceneType, templateId: number): TemplateMeta {
  const list = TEMPLATE_CATALOG[type];
  return list.find((t) => t.id === templateId) ?? list[0];
}
