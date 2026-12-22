import { useState } from 'react';
import InstallFirmwareScreen from '@/screens/InstallFirmwareScreen';
import MeasureScreen from '@/screens/MeasureScreen';
import ShaperScreen from '@/screens/ShaperScreen';
import {
  Stepper,
  StepperIndicator,
  StepperItem,
  StepperNav,
  StepperSeparator,
  StepperTitle,
  StepperTrigger,
} from '@/components/ui/stepper';
import { Check, LoaderCircleIcon } from 'lucide-react';
import { REPO_URL } from '@/constants';
import { useHost } from '@/host';

type Screen = 'install' | 'measure' | 'shaper';

const steps: { title: string; screen: Screen }[] = [
  {
    title: 'Install firmware',
    screen: 'install',
  },
  {
    title: 'Measure axis',
    screen: 'measure',
  },
  {
    title: 'Optimize shaper',
    screen: 'shaper',
  },
];

const screenFromStep = (step: number): Screen =>
  steps[Math.max(0, Math.min(steps.length - 1, step - 1))].screen;

const stepFromScreen = (screen: Screen): number => {
  const idx = steps.findIndex((s) => s.screen === screen);
  return (idx >= 0 ? idx : 0) + 1;
};

function App() {
  const [screen, setScreen] = useState<Screen>('install');
  const currentStep = stepFromScreen(screen);
  useHost();

  return (
    <div className="bg-background flex h-screen flex-col">
      <header className="border-border shrink-0 border-b">
        <div className="px-6 py-2">
          <div className="flex items-center gap-6">
            <span className="min-w-0 truncate text-xl font-bold">Marlin USB Resonance Tester</span>
            <a
              className="text-muted-foreground ml-auto inline-flex shrink-0 text-xs underline decoration-dotted underline-offset-2"
              href={REPO_URL}
              target="_blank"
              rel="noreferrer"
            >
              GitHub repository
            </a>
          </div>

          <div className="mt-2 flex justify-end">
            <Stepper
              value={currentStep}
              onValueChange={(next) => setScreen(screenFromStep(next))}
              indicators={{
                completed: <Check className="size-4" />,
                loading: <LoaderCircleIcon className="size-4 animate-spin" />,
              }}
              className="min-w-90"
            >
              <StepperNav className="items-center gap-2">
                {steps.map((step, index) => (
                  <StepperItem key={step.screen} step={index + 1} className="items-center">
                    <StepperTrigger className="flex items-center gap-2 px-2">
                      <StepperIndicator>{index + 1}</StepperIndicator>
                      <div className="hidden min-w-0 sm:block">
                        <StepperTitle className="truncate">{step.title}</StepperTitle>
                      </div>
                    </StepperTrigger>

                    {steps.length > index + 1 && (
                      <StepperSeparator className="group-data-[state=completed]/step:bg-primary" />
                    )}
                  </StepperItem>
                ))}
              </StepperNav>
            </Stepper>
          </div>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-auto px-6 py-6">
        {screen === 'install' ? (
          <InstallFirmwareScreen />
        ) : screen === 'measure' ? (
          <MeasureScreen />
        ) : (
          <ShaperScreen />
        )}
      </div>

      {/* Appropriate Legal Notices (GPLv3 section 5(d)); the attribution must stay, see NOTICE. */}
      <footer
        className="border-border text-muted-foreground shrink-0 border-t px-6 py-1.5 text-xs"
        data-testid="legal-notices"
      >
        Marlin USB Resonance Tester by David Buezas · © 2025–2026 ·{' '}
        <a
          className="underline"
          href={`${REPO_URL}/blob/main/LICENSE`}
          target="_blank"
          rel="noreferrer"
        >
          GPL-3.0-or-later
        </a>
        , no warranty ·{' '}
        <a className="underline" href={REPO_URL} target="_blank" rel="noreferrer">
          source
        </a>{' '}
        ·{' '}
        <a
          className="underline"
          href={`${REPO_URL}/blob/main/NOTICE`}
          target="_blank"
          rel="noreferrer"
        >
          credits
        </a>
      </footer>
    </div>
  );
}

export default App;
