import PublicHeader from "@/components/PublicHeader";
import OrbitingServices from "@/components/OrbitingServices";
import {
  HomeHero,
  ServicesPanel,
  TrustHighlights,
  RequestSection,
  AboutSection,
  ContactFooter,
} from "@/components/public/HomeSections";
import styles from "./home.module.css";

export const metadata = {
  title: "The Cam Crew_TVM | CCTV & Security Solutions",
  description:
    "CCTV surveillance, security systems, access control and installation services in Trivandrum, Kerala.",
};

export default function HomePage() {
  return (
    <div className={styles.page}>
      <PublicHeader />
      <main>
        <HomeHero>
          <ServicesPanel />
        </HomeHero>
        <TrustHighlights />
        <OrbitingServices />
        <RequestSection />
        <AboutSection />
      </main>
      <ContactFooter />
    </div>
  );
}
