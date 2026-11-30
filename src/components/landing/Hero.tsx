import { Button } from "@/components/ui/button";
import { ArrowRight } from "lucide-react";
import { Link } from "react-router-dom";
import { Contrive8Logo } from "@/components/brand/Contrive8Logo";

export function Hero() {
  return (
    <section className="pt-32 pb-24 sm:pt-40 sm:pb-32">
      <div className="container mx-auto px-4 sm:px-6">
        {/* Headline and call to action on the left, the official logo on the right; on a phone the logo sits below the text. */}
        <div className="mx-auto grid max-w-6xl items-center gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] lg:gap-8">
          <div className="flex flex-col items-center text-center lg:items-start lg:text-left">
            <h1 className="font-display text-5xl sm:text-6xl lg:text-[3.6rem] xl:text-7xl font-semibold leading-[1.05] tracking-tight text-foreground">
              Build the Next{" "}
              <span className="relative inline-block">
                <span className="text-primary">Big Thing.</span>
                <span aria-hidden className="absolute left-0 right-0 -bottom-1 sm:-bottom-2 h-[3px] sm:h-[4px] bg-primary" />
              </span>
              <span className="mt-2 block text-foreground/90">From Nothing to Infinity.</span>
            </h1>

            <p className="mt-6 text-lg sm:text-xl text-muted-foreground max-w-2xl leading-relaxed">
              Powered by your brain and AI, taking your ideas from nothing to Infinity. A complete Ecosystem on one platform.
            </p>

            <div className="mt-10 flex justify-center lg:justify-start">
              <Button size="lg" className="text-base px-7 h-12" asChild>
                <Link to="/auth">
                  Start Building Free
                  <ArrowRight className="ml-2 w-4 h-4" />
                </Link>
              </Button>
            </div>
          </div>

          <div className="flex justify-center lg:justify-end">
            <Contrive8Logo variant="hero" animated label="CONTRIVE8 infinity-brain logo: an infinity symbol around a neural-network brain with a lightning bolt" />
          </div>
        </div>
      </div>
    </section>
  );
}
