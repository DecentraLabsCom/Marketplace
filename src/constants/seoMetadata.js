export const SITE_NAME = 'DecentraLabs Marketplace'

export const SITE_METADATA = {
  en: {
    language: 'English',
    title: 'DecentraLabs Marketplace | Remote STEM Labs',
    description: 'Find remote STEM labs and FMU simulations for university and vocational students and educators. Explore engineering experiments through your institution.',
  },
  es: {
    language: 'Español',
    title: 'DecentraLabs Marketplace | Laboratorios STEM remotos',
    description: 'Descubre laboratorios remotos y simulaciones FMU para estudios STEM universitarios y de FP. Explora prácticas de ingeniería y accede mediante tu institución.',
  },
  ru: {
    language: 'Русский',
    title: 'DecentraLabs Marketplace | Удалённые STEM-лаборатории',
    description: 'Найдите удалённые лаборатории и симуляции FMU для вузов и профобразования. Проводите инженерные эксперименты через свою организацию.',
  },
  'zh-CN': {
    language: '简体中文',
    title: 'DecentraLabs Marketplace｜STEM 远程实验室',
    description: '探索适用于大学和职业技术教育的远程实验室与 FMU 仿真，通过所在院校开展工程实践。',
  },
  ja: {
    language: '日本語',
    title: 'DecentraLabs Marketplace｜STEM遠隔実験室',
    description: '大学や職業教育のSTEM授業で使える遠隔実験室とFMUシミュレーションを探し、所属機関を通じて工学実験に取り組めます。',
  },
  'hi-IN': {
    language: 'हिन्दी',
    title: 'DecentraLabs Marketplace | STEM के लिए दूरस्थ प्रयोगशालाएँ',
    description: 'विश्वविद्यालय और व्यावसायिक STEM पाठ्यक्रमों के लिए दूरस्थ प्रयोगशालाएँ और FMU सिमुलेशन खोजें। अपनी संस्था के माध्यम से इंजीनियरिंग प्रयोग करें।',
  },
  'pt-BR': {
    language: 'Português (Brasil)',
    title: 'DecentraLabs Marketplace | Laboratórios STEM remotos',
    description: 'Estudantes e docentes de cursos STEM universitários e técnicos podem explorar laboratórios remotos e simulações FMU pela sua instituição.',
  },
  de: {
    language: 'Deutsch',
    title: 'DecentraLabs Marketplace | Remote STEM-Labore',
    description: 'Studierende und Lehrende finden Remote-Labore und FMU-Simulationen für MINT an Hochschulen und in der Berufsbildung – über ihre Institution.',
  },
  fr: {
    language: 'Français',
    title: 'DecentraLabs Marketplace | Laboratoires STEM à distance',
    description: 'Étudiants et enseignants trouvent des laboratoires à distance et des simulations FMU pour les formations STEM à l’université et en filière professionnelle.',
  },
  it: {
    language: 'Italiano',
    title: 'DecentraLabs Marketplace | Laboratori STEM remoti',
    description: 'Scopri laboratori remoti e simulazioni FMU per corsi STEM universitari e di formazione professionale. Svolgi esperimenti di ingegneria tramite il tuo istituto.',
  },
  ms: {
    language: 'Bahasa Melayu',
    title: 'DecentraLabs Marketplace | Makmal STEM Jarak Jauh',
    description: 'Terokai makmal jarak jauh dan simulasi FMU untuk pengajian STEM di universiti dan pendidikan teknikal. Jalankan eksperimen kejuruteraan melalui institusi anda.',
  },
  id: {
    language: 'Bahasa Indonesia',
    title: 'DecentraLabs Marketplace | Laboratorium STEM Jarak Jauh',
    description: 'Mahasiswa dan pengajar dapat menemukan lab jarak jauh serta simulasi FMU untuk pendidikan STEM di perguruan tinggi dan pendidikan vokasi.',
  },
  ko: {
    language: '한국어',
    title: 'DecentraLabs Marketplace | 원격 STEM 실험실',
    description: '대학 및 직업교육 STEM 과정을 위한 원격 실험실과 FMU 시뮬레이션을 찾아보세요. 소속 기관을 통해 공학 실험을 진행할 수 있습니다.',
  },
  bn: {
    language: 'বাংলা',
    title: 'DecentraLabs Marketplace | দূরবর্তী STEM ল্যাব',
    description: 'বিশ্ববিদ্যালয় ও কারিগরি শিক্ষার STEM কোর্সের জন্য দূরবর্তী ল্যাব এবং FMU সিমুলেশন খুঁজুন। আপনার প্রতিষ্ঠানের মাধ্যমে প্রকৌশল পরীক্ষা করুন।',
  },
  ar: {
    language: 'العربية',
    title: 'DecentraLabs Marketplace | مختبرات STEM عن بُعد',
    description: 'اكتشف مختبرات عن بُعد ومحاكاة FMU لبرامج STEM الجامعية والتعليم المهني، ونفّذ تجارب هندسية من خلال مؤسستك التعليمية.',
  },
}

export const DEFAULT_SITE_METADATA = SITE_METADATA.en

export function createPageMetadata({ title, description, path }) {
  const fullTitle = title.includes(SITE_NAME) ? title : `${title} | ${SITE_NAME}`
  return {
    title: fullTitle,
    description,
    alternates: { canonical: path },
    openGraph: {
      type: 'website',
      siteName: SITE_NAME,
      title: fullTitle,
      description,
      url: path,
      locale: 'en_US',
      images: ['/opengraph-image'],
    },
    twitter: {
      card: 'summary_large_image',
      title: fullTitle,
      description,
      images: ['/twitter-image'],
    },
  }
}

export function createPrivatePageMetadata(title) {
  return {
    title: `${title} | ${SITE_NAME}`,
    robots: { index: false, follow: false },
  }
}
