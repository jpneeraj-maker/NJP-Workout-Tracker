import {
  ChartNoAxesCombined,
  Dumbbell,
  History,
  Images,
  PersonStanding,
  Settings,
} from "lucide-react";
import landingBg from "../landing-bg.png";

const baseBtn =
  "rounded-xl flex items-center justify-center border backdrop-blur-sm bg-black/35 active:scale-95 transition-all";

export default function LandingPage({
  setActiveTab,
  setActiveScreen,
  setSettingsSource,
  startStretchOnly,
}) {
  const openRepo = () => {
    window.history.pushState({ screen: "app" }, "");
    setActiveTab("repo");
    setActiveScreen("app");
  };

  const openAnalytics = () => {
    window.history.pushState({ screen: "app" }, "");
    setActiveTab("analytics");
    setActiveScreen("app");
  };

  const openSettings = () => {
    window.history.pushState({ screen: "app" }, "");
    if (setSettingsSource) {
      setSettingsSource("landing");
    }
    setActiveTab("settings");
    setActiveScreen("app");
  };

  const openStretch = () => {
    window.history.pushState({ screen: "app" }, "");
    if (typeof startStretchOnly === "function") {
      startStretchOnly();
    }
  };

  const openWorkout = () => {
    window.history.pushState({ screen: "app" }, "");
    setActiveTab("workout");
    setActiveScreen("app");
  };

  const openHistory = () => {
    window.history.pushState({ screen: "app" }, "");
    setActiveTab("history");
    setActiveScreen("app");
  };

  const utilityButtons = (
    <>
      <button
        type="button"
        aria-label="Exercise Repo"
        title="Exercise Repo"
        onClick={openRepo}
        className={`${baseBtn} h-11 w-11 border-amber-400/45 text-[#d7c7a4] landscape:h-12 landscape:w-12`}
      >
        <Images size={17} strokeWidth={1.6} />
      </button>

      <button
        type="button"
        aria-label="Analytics"
        title="Analytics"
        onClick={openAnalytics}
        className={`${baseBtn} h-11 w-11 border-emerald-400/45 text-[#d7c7a4] landscape:h-12 landscape:w-12`}
      >
        <ChartNoAxesCombined size={17} strokeWidth={1.6} />
      </button>

      <button
        type="button"
        aria-label="Settings"
        title="Settings"
        onClick={openSettings}
        className={`${baseBtn} h-11 w-11 border-stone-400/40 text-[#d7c7a4] landscape:h-12 landscape:w-12`}
      >
        <Settings size={17} strokeWidth={1.6} />
      </button>
    </>
  );

  const primaryButtons = ({ size = "portrait" } = {}) => {
    const isLandscape = size === "landscape";
    return (
      <>
        <button
          type="button"
          aria-label="Stretch"
          title="Stretch"
          onClick={openStretch}
          className={`${baseBtn} h-16 w-16 border-sky-400/50 text-[#d7c7a4]`}
        >
          <PersonStanding size={isLandscape ? 28 : 26} strokeWidth={1.7} />
        </button>

        <button
          type="button"
          aria-label="Workout"
          title="Workout"
          onClick={openWorkout}
          className={`${baseBtn} rounded-2xl border-2 border-[#c7a86a] text-[#d7c7a4] shadow-[0_0_28px_rgba(199,168,106,0.22)] ${
            isLandscape ? "h-[4.75rem] w-44" : "h-16 w-36 sm:w-40"
          }`}
        >
          <Dumbbell size={isLandscape ? 36 : 32} strokeWidth={1.75} />
        </button>

        <button
          type="button"
          aria-label="History"
          title="History"
          onClick={openHistory}
          className={`${baseBtn} h-16 w-16 border-violet-400/45 text-[#d7c7a4]`}
        >
          <History size={isLandscape ? 28 : 26} strokeWidth={1.7} />
        </button>
      </>
    );
  };

  return (
    <div className="fixed inset-0 flex flex-col bg-black landscape:block">
      <div className="relative min-h-0 flex-1 landscape:absolute landscape:inset-0">
        <div
          aria-hidden="true"
          className="absolute inset-0 landing-hero-bg"
          style={{
            backgroundImage: `url(${landingBg})`,
            backgroundSize: "cover",
            backgroundRepeat: "no-repeat",
          }}
        />

        {/* Soft edge vignette so chrome stays readable over the photo */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 hidden bg-gradient-to-r from-black/45 via-transparent to-black/50 landscape:block"
        />

        {/* Portrait: top-left utility stack */}
        <div className="absolute left-0 top-0 z-10 flex flex-col gap-2 pt-[max(0.85rem,env(safe-area-inset-top))] pl-[max(0.85rem,env(safe-area-inset-left))] landscape:hidden">
          {utilityButtons}
        </div>

        {/* Landscape: left utility rail */}
        <div className="absolute left-0 top-1/2 z-10 hidden -translate-y-1/2 flex-col gap-3 pl-[max(1rem,env(safe-area-inset-left))] landscape:flex">
          {utilityButtons}
        </div>

        {/* Landscape: brand lockup */}
        <div className="pointer-events-none absolute bottom-6 left-[max(1.25rem,env(safe-area-inset-left))] z-10 hidden landscape:block">
          <div className="text-[11px] uppercase tracking-[0.35em] text-[#d7c7a4]/70">
            NJP
          </div>
          <div className="mt-1 text-2xl font-semibold tracking-tight text-white/90">
            Workout Tracker
          </div>
        </div>

        {/* Landscape: right primary CTA rail */}
        <div className="absolute right-0 top-1/2 z-10 hidden -translate-y-1/2 flex-col items-center gap-4 pr-[max(1.25rem,env(safe-area-inset-right))] animate-[fadeIn_0.7s_ease_forwards] landscape:flex">
          {primaryButtons({ size: "landscape" })}
        </div>
      </div>

      {/* Portrait bottom dock */}
      <div className="relative z-10 shrink-0 bg-black/80 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-4 backdrop-blur-[2px] landscape:hidden">
        <div className="mx-auto flex w-full max-w-md items-end justify-center gap-4 px-4 animate-[fadeIn_0.7s_ease_forwards] sm:gap-5">
          {primaryButtons({ size: "portrait" })}
        </div>
      </div>
    </div>
  );
}
