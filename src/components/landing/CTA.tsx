import { Button } from "@/components/ui/button";
import { ArrowRight } from "lucide-react";
import { BrandMark } from "@/components/brand/BrandMark";
import { Link } from "react-router-dom";

export function CTA() {
  return (
    <section className="py-24 sm:py-32">
      <div className="container mx-auto px-4 sm:px-6">
        <div className="rounded-lg bg-primary px-6 py-16 sm:px-12 sm:py-24 text-center text-primary-foreground">
          <div className="max-w-3xl mx-auto">
            <BrandMark className="mx-auto mb-8 w-28" detail={false} onDark />
            <h2 className="font-display text-4xl sm:text-5xl font-semibold tracking-tight">Ready to build something great?</h2>
            <p className="mt-6 text-lg text-primary-foreground/80 max-w-xl mx-auto">
              Join founders, mentors, and investors building the future. Your next breakthrough is just one click away.
            </p>
            <div className="mt-10">
              <Button size="lg" variant="secondary" className="text-base px-8 h-12" asChild>
                <Link to="/auth">
                  Get Started Free
                  <ArrowRight className="ml-2 w-4 h-4" />
                </Link>
              </Button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
