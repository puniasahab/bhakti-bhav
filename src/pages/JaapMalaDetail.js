import { useEffect, useState, useContext } from "react";
import { useParams } from "react-router-dom";
import DevotionalHeader from "../components/DevotionalHeader";
import Footer from "../components/Footer";
import { Swiper, SwiperSlide } from "swiper/react";
import "swiper/css";
import "swiper/css/pagination";
import { Navigation } from "swiper/modules";
import { LanguageContext } from "../contexts/LanguageContext";
import Loader from "../components/Loader";
import { ChevronLeft, ChevronRight } from "lucide-react";
import PageTitleCard from "../components/PageTitleCard";
import useGA4BaseParams from "../hooks/useGA4BaseParams";
import useGA4Tracker from "../hooks/useGA4Tracker";
import { GA4Events } from "../utils/ga4Events.enum";

function JaapMalaDetail() {
  const { id } = useParams();
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const { language, fontSize, setLanguage, setFontSize } = useContext(LanguageContext);
  const [currentIndex, setCurrentIndex] = useState(1);


  const baseParams = useGA4BaseParams("Jaap Mala Detail Screen");
  const { trackEvent } = useGA4Tracker(baseParams);

  // Function to convert Hindi numerals to English numerals
  // const convertHindiToEnglishNumerals = (text) => {
  //   if (!text) return text;
  //   const hindiNumerals = ['०', '१', '२', '३', '४', '५', '६', '७', '८', '९'];
  //   const englishNumerals = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];
    
  //   let convertedText = text;
  //   hindiNumerals.forEach((hindi, index) => {
  //     convertedText = convertedText.replace(new RegExp(hindi, 'g'), englishNumerals[index]);
  //   });
  //   return convertedText;
  // };

  useEffect(() => {
    fetch(`https://api.bhaktibhav.app/api/v1/frontend/jaapmala/${id}`)
      .then((res) => res.json())
      .then((data) => {
        console.log("API Response:", data);
        setDetail(data.data);
        setLoading(false);
      })
      .catch((err) => console.error(err));
  }, [id]);

  if (loading) return <Loader message="🙏 Loading भक्ति भाव 🙏" size={200} logo="/img/logo_splash.png" />;
  if (!detail) return <p className="text-center mt-10">No data found!</p>;
  const HighlightNumbers = (text) => {

        // Split text into segments — words, numbers, and symbols
        const parts = text.split(/(\d+)/g);

        return (
            <span>
                {parts.map((part, index) =>
                    /^\d+$/.test(part) ? (
                        <span
                            key={index}
                            style={{
                                fontFamily: "Roboto Mono, monospace",
                                // fontWeight: "600",
                                color: "black",
                            }}
                        >
                            {part}
                        </span>
                    ) : (
                        <span key={index}>{part.replace(/,/g, ']').replace(/\(/g, "¼").replace(/\)/g, "½").replace(/-/g, " ").replace(/\:/g, "ः").replace(/\//g, " ").replace(/"/g, "”")       // Replace plain English quotes with right Hindi quote
                                    .replace(/``|''/g, "”")   // Replace double single quotes
                                    .replace(/“/g, "")       // Normalize any weird quote forms
                                    .replace(/”/g, "")}</span>
                    )
                )}
            </span>
        );
    };
  return (
    <>
      <DevotionalHeader>
        <PageTitleCard
          variant="attached"
          titleHi={detail.title.hi}
          titleEn={detail.title.en ? `(${detail.title.en.replace(/^\(|\)$/g, "")})` : ""}
          isHinglishLanguageSelected
          customEngFontSize="14px"
          customFontSize="16px"
          isFromJaapMala
        />
      </DevotionalHeader>

      <div className="container mx-auto px-4 relative">
        
        {/* Count Display */}
        <div className="text-center mb-4 mt-4">
          <span className="bg-[rgba(255,250,244,0.8)] px-4 py-2 rounded-full theme_text font-semibold text-sm font-eng">
            {currentIndex} / {detail?.names?.length || 0}
          </span>
        </div>

        <Swiper
          pagination={{ clickable: true }}
          modules={[Navigation]}
          navigation={{
            nextEl: ".swiper-button-next",
            prevEl: ".swiper-button-prev",
          }}
          spaceBetween={20}
          slidesPerView={1}
          className="mySwiper"
          onSlideChange={(swiper) => setCurrentIndex(swiper.activeIndex + 1)}
        >
          {detail?.names &&
            detail.names.map((item, index) => {
              const nameHi = item?.name?.hi?.trim() || "";
              const nameEn = item?.name?.en?.trim() || "";
              // English name may be empty in the API; fall back to the Hindi name in English mode
              const showHiName = language === 'hinglish' || language === 'hi' || (language === 'en' && !nameEn);
              const showEnName = (language === 'hinglish' || language === 'en') && !!nameEn;
              return (
              <SwiperSlide key={item.id || index}>
                <div className="flex flex-col items-center justify-center px-4">
                  <div
                    className="relative w-[95%] max-w-md px-6 py-[150px] text-center jaapmala_bg" >
                    {showHiName && <p className="text-[20px] font-bold text-red-900 mb-2">
                      {nameHi}
                    </p>}
                    {showEnName && <p className="text-[20px] font-bold text-red-900 mb-2 font-eng">
                      {nameEn}
                    </p>}
                  </div>

                  <div className="mt-6 text-center max-w-md">
                    <p className={`text-2xl font-semibold theme_text mb-4 ${language === 'en' ? "font-eng" : "font-hindi"}`}>{language === 'hinglish' || language === 'hi' ? "अर्थ" : "Meaning"}</p>
                    {(language === 'hinglish' || language === 'hi') && <p className="text-lg md:text-lg text-gray-700">
                      {HighlightNumbers(item.meaning.hi)}
                    </p>}
                    {(language === 'hinglish' || language === 'en') && <p className="text-lg text-gray-500 font-eng">
                      {item.meaning.en}
                    </p>}
                  </div>
                </div>
              </SwiperSlide>
              );
            })}
        </Swiper>

        <div
          className="swiper-button-prev absolute top-1/2 left-2 -translate-y-1/2 bg-white rounded-full p-2 shadow z-20"
          onClick={() => {
            console.log("[JaapMalaDetail] Previous arrow clicked | id:", id, "| name:", detail?.title?.en);
            trackEvent(GA4Events.jaap_bead_previous_arrow_tapped, {
              jaapMalaId: id,
              jaapMalaName: detail?.title?.en,
              event_label: "previous_arrow_clicked_inside_jaap_mala_details_page",
            });
          }}
        >
          <ChevronLeft className="theme_text" />
        </div>
        <div
          className="swiper-button-next absolute top-1/2 right-2 -translate-y-1/2 bg-white rounded-full p-2 shadow z-20"
          onClick={() => {
            console.log("[JaapMalaDetail] Next arrow clicked | id:", id, "| name:", detail?.title?.en);
            trackEvent(GA4Events.jaap_bead_next_arrow_tapped, {
              jaapMalaId: id,
              jaapMalaName: detail?.title?.en,
              event_label: "next_arrow_clicked_inside_jaap_mala_details",
            });
          }}
        >
          <ChevronRight className="theme_text" />
        </div>
      </div>
      
    </>
  );
}

export default JaapMalaDetail;
