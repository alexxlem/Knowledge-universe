import { useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';

interface PWAInstallButtonProps {
  variant?: 'compact' | 'full';
}

export function PWAInstallButton({ variant = 'compact' }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    if (variant === 'full') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs text-emerald-300">
          <Smartphone className="h-3.5 w-3.5" />
          <span>Application installée (mises à jour automatiques actives)</span>
        </span>
      );
    }
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      await install();
    } else {
      setShowGuide(true);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        title="Installer l’application sur votre appareil"
        className={
          variant === 'full'
            ? 'inline-flex items-center gap-2 rounded-md border border-slate-700 bg-[#0E131D] px-3.5 py-2 text-xs font-medium text-slate-100 transition-colors hover:bg-slate-800 whitespace-nowrap'
            : 'inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-800 bg-[#0E131D] px-2.5 text-xs text-slate-200 transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0'
        }
      >
        <Download className="h-3.5 w-3.5" />
        <span className={variant === 'compact' ? 'hidden lg:inline' : ''}>
          {isInstallable ? 'Installer l’app' : 'Installer'}
        </span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-guide-title"
        >
          <div className="w-full max-w-sm space-y-4 rounded-xl border border-slate-800 bg-[#0E131D] p-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 id="pwa-guide-title" className="text-sm font-semibold text-slate-100">
                Installer Knowledge Universe
              </h3>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Fermer"
                className="flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-slate-800 hover:text-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {isIOS ? (
              <ol className="list-decimal space-y-2 pl-5 text-xs leading-relaxed text-slate-300">
                <li>Touchez le bouton <strong>Partager</strong> dans la barre de Safari.</li>
                <li>Choisissez <strong>Sur l’écran d’accueil</strong> puis confirmez.</li>
              </ol>
            ) : (
              <ol className="list-decimal space-y-2 pl-5 text-xs leading-relaxed text-slate-300">
                <li>Ouvrez le menu <strong>•••</strong> de Chrome / Edge sur votre téléphone ou ordinateur.</li>
                <li>Choisissez <strong>Installer l’application</strong> ou <strong>Ajouter à l’écran d’accueil</strong>.</li>
              </ol>
            )}

            <p className="text-[11px] leading-relaxed text-slate-500">
              Avantage : contrairement à un fichier APK figé, la version installée (PWA) se met à jour automatiquement à chaque nouvelle publication de l’application, et vos modifications Notion s’enregistrent directement en ligne.
            </p>

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full rounded-md bg-slate-800 py-2 text-xs font-medium text-slate-100 hover:bg-slate-700"
            >
              Fermer
            </button>
          </div>
        </div>
      )}
    </>
  );
}
