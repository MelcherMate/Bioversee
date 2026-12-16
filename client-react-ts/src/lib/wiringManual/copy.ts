/**
 * Localized step-by-step copy (English, German, Hungarian) for the dynamic
 * IKEA-style hardware assembly & wiring manual PDF.
 */

export type ManualLang = "en" | "de" | "hu";

export function resolveManualLang(raw?: string): ManualLang {
  const code = (raw ?? "en").toLowerCase();
  if (code.startsWith("de")) return "de";
  if (code.startsWith("hu")) return "hu";
  return "en";
}

export interface ManualCopy {
  kicker: string;
  coverTitle: string;
  channelsBadge: (n: number) => string;
  safetyTitle: string;
  safetyPower: string;
  safetyStrip: string;
  safetyIsolate: string;
  toolsLabel: string;
  toolsList: string;
  heroCaption: string;
  partsTitle: string;
  partsAddBadge: (n: number) => string;
  connectionsInStep: string;
  checksInStep: string;
  moreOnChecklist: (n: number) => string;
  masterTitle: string;
  masterLede: string;
  colDone: string;
  colTerminal: string;
  colType: string;
  colUnit: string;
  colSignal: string;
  colSymbol: string;
  notesTitle: string;
  footerDoc: string;
  pageOf: (cur: number, total: number) => string;
  steps: {
    piMountTitle: string;
    piMountBody: string;
    piMountChecks: [string, string, string];
    piI2cTitle: string;
    piI2cBody: string;
    piOwTitle: string;
    piOwBody: string;
    piAiTitle: string;
    piAiBody: string;
    piRelayTitle: string;
    piRelayBody: string;
    piAoTitle: string;
    piAoBody: string;
    revpiRailTitle: string;
    revpiRailBody: string;
    revpiPowerTitle: string;
    revpiPowerBody: string;
    revpiPowerChecks: [string, string, string];
    revpiDioTitle: string;
    revpiDioBody: string;
    revpiAnalogTitle: string;
    revpiAnalogBody: string;
    revpiPt100Title: string;
    revpiPt100Body: string;
    loopTitle: string;
    loopBody: string;
    loopChecks: [string, string, string, string];
  };
}

export const MANUAL_COPY: Record<ManualLang, ManualCopy> = {
  en: {
    kicker: "ASSEMBLY & WIRING MANUAL",
    coverTitle: "Step-by-step hardware wiring guide",
    channelsBadge: (n) => `${n} CHANNELS`,
    safetyTitle: "BEFORE YOU START",
    safetyPower: "Keep 5 V & 24 V power unplugged until every wire is checked.",
    safetyStrip: "Strip 6–7 mm and crimp ferrules on stranded screw-terminal leads.",
    safetyIsolate: "Switch pumps, heaters & valves through relays — never from 3.3 V pins.",
    toolsLabel: "TOOLS",
    toolsList: "2.5 mm screwdriver · stripper · multimeter",
    heroCaption: "FIG. 0 · CONTROLLER & I/O OVERVIEW FOR YOUR PLANT",
    partsTitle: "PARTS & MODULES IN THIS PLAN",
    partsAddBadge: (n) => `+${n} to add`,
    connectionsInStep: "WIRES IN THIS STEP",
    checksInStep: "ASSEMBLY CHECKS",
    moreOnChecklist: (n) => `+${n} more channels listed on the final checklist page`,
    masterTitle: "Master terminal & loop-check sheet",
    masterLede:
      "Tick each wire as you tighten its terminal, then verify live readings and 5-second output tests in Bioversee before starting production.",
    colDone: "OK",
    colTerminal: "Terminal",
    colType: "Type",
    colUnit: "Unit",
    colSignal: "Signal",
    colSymbol: "Channel name",
    notesTitle: "Commissioning notes",
    footerDoc: "Bioversee Hardware Manual",
    pageOf: (c, t) => `Page ${c} / ${t}`,
    steps: {
      piMountTitle: "Mount boards & locate Pin 1 (power unplugged)",
      piMountBody:
        "Fasten the Raspberry Pi and add-on boards onto insulated standoffs with the 5 V USB-C cable unplugged. Orient the 40-pin header using Pin 1 (3V3 square pad by the SD-card end; outer edge is 5V).",
      piMountChecks: [
        "5 V USB-C and 24 V field supplies are unplugged",
        "All PCBs sit on standoffs clear of metal surfaces",
        "Pin 1 (3V3, inner SD-card corner) identified on the 40-pin header",
      ],
      piI2cTitle: "Daisy-chain the 4-wire I²C bus & set addresses",
      piI2cBody:
        "Connect Pi Pin 1 (3V3), Pin 6 (GND), Pin 3 (GPIO2 · SDA) and Pin 5 (GPIO3 · SCL) across every I²C board. When using more than one board of the same kind, strap each ADDR / A0–A2 pin as listed below.",
      piOwTitle: "Wire 1-Wire temperature probes & 4.7 kΩ pull-up",
      piOwBody:
        "Join all DS18B20 probes in parallel to Pin 17 (3V3, red), Pin 7 (GPIO4, yellow/data) and Pin 9 (GND, black). Bridge one 4.7 kΩ pull-up resistor between 3V3 and GPIO4.",
      piAiTitle: "Wire 4–20 mA sensors with 150 Ω shunt resistors",
      piAiBody:
        "Place one 150 Ω 0.1% resistor directly between each used ADS1115 input (A0–A3) and GND (converts 4–20 mA to 0.60–3.00 V). Wire +24 V to Sensor+, Sensor- to Ax, and bond 24 V 0V to Pi/ADC GND.",
      piRelayTitle: "Wire switched actuators (relays) & digital inputs",
      piRelayBody:
        "Route each digital output pin to its opto-isolated relay input (INx), then switch the pump or valve supply through COM and NO so motor power stays isolated from the Pi. Wire 24 V feedback signals through opto-inputs.",
      piAoTitle: "Wire 0–10 V analog speed & valve controls",
      piAoBody:
        "Connect the Pi PWM-to-0–10 V converter (Pin 12 / Pin 33) or MCP4728 DAC channel output to the drive's 0–10 V+ control input, and tie AGND to the drive's signal reference.",
      revpiRailTitle: "Snap modules onto the 35 mm DIN rail & lock PiBridge",
      revpiRailBody:
        "Clip the KUNBUS RevPi base and I/O modules onto the DIN rail from left to right in the exact order below. Press each top PiBridge U-connector straight down until it clicks flush.",
      revpiPowerTitle: "Connect 24 V DC supply & functional earth (X4)",
      revpiPowerBody:
        "With the 24 V supply switched off, wire +24 V, 0 V and functional earth (FE) to the bottom X4 plug of the RevPi base, and feed 24 V / 0 V to each DIO/DO/DI field-supply plug.",
      revpiPowerChecks: [
        "24 V DC breaker / PSU mains input is switched OFF",
        "RevPi X4 wired: Pin 1 = +24 V, Pin 2 = 0 V, Pin 4 = FE (earth)",
        "I/O module field supply plugs connected to 24 V / 0 V common rail",
      ],
      revpiDioTitle: "Wire digital outputs (via interposing relays) & inputs",
      revpiDioBody:
        "Drive an interposing DIN-rail relay or contactor coil (A1/A2) from each O_n / DIO output, and switch pump or valve power across contacts 11/14. Land 24 V running/open feedback signals on I_n inputs.",
      revpiAnalogTitle: "Wire 4–20 mA sensor loops & 0–10 V actuators",
      revpiAnalogBody:
        "Route 2-wire 4–20 mA transmitters from +24 V into AI_n+ and return AI_n- to 0 V (enable current mode in piCtory / jumper on AIO). Connect 0–10 V stirrer, aerator and valve drives to AO_n and GND.",
      revpiPt100Title: "Connect 3-wire Pt100 temperature probes",
      revpiPt100Body:
        "Land each 3-wire Pt100 RTD probe onto its RevPi AIO RTD channel (excitation, sense compensation lead and return). For 2-wire probes, fit a short jumper wire between excitation and sense.",
      loopTitle: "Inspect, power on & run Bioversee Loop Check",
      loopBody:
        "Tug-test every screw terminal and confirm voltages with a multimeter before powering on. In Bioversee, send the wiring plan and test every sensor and output in Loop Check before enabling automatic control.",
      loopChecks: [
        "Tug-test terminals; no stray copper strands or shorted rails",
        "Power on controller and confirm green status LED + Online badge",
        "Click “Send wiring” in Bioversee and check live sensor values",
        "Use “Test” (5 s) on each actuator before enabling “Controller runs this plan”",
      ],
    },
  },
  de: {
    kicker: "MONTAGE- & VERDRAHTUNGSANLEITUNG",
    coverTitle: "Schritt-für-Schritt-Hardware-Verdrahtung",
    channelsBadge: (n) => `${n} KANÄLE`,
    safetyTitle: "VOR DEM START",
    safetyPower: "5-V- und 24-V-Versorgung erst anschließen, wenn alle Drähte geprüft sind.",
    safetyStrip: "Litzen 6–7 mm abisolieren und Aderendhülsen für Schraubklemmen pressen.",
    safetyIsolate: "Pumpen, Heizer & Ventile immer über Relais schalten — nie direkt an 3,3 V.",
    toolsLabel: "WERKZEUG",
    toolsList: "2,5-mm-Schraubendreher · Abisolierer · Multimeter",
    heroCaption: "ABB. 0 · STEUERUNG & I/O-ÜBERSICHT IHRER ANLAGE",
    partsTitle: "BAUTEILE & MODULE DIESES PLANS",
    partsAddBadge: (n) => `+${n} ergänzen`,
    connectionsInStep: "KLEMMEN IN DIESEM SCHRITT",
    checksInStep: "MONTAGEPRÜFUNG",
    moreOnChecklist: (n) => `+${n} weitere Kanäle auf der Gesamtcheckliste am Ende`,
    masterTitle: "Gesamtklemmenplan & Loop-Check-Liste",
    masterLede:
      "Haken Sie jede Leitung nach dem Festziehen ab und prüfen Sie Live-Werte sowie den 5-Sekunden-Ausgangstest in Bioversee vor dem Automatikbetrieb.",
    colDone: "OK",
    colTerminal: "Klemme",
    colType: "Typ",
    colUnit: "Einheit",
    colSignal: "Signal",
    colSymbol: "Kanalname",
    notesTitle: "Hinweise zur Inbetriebnahme",
    footerDoc: "Bioversee Hardware-Handbuch",
    pageOf: (c, t) => `Seite ${c} / ${t}`,
    steps: {
      piMountTitle: "Platinen montieren & Pin 1 finden (stromlos)",
      piMountBody:
        "Montieren Sie Raspberry Pi und Zusatzmodule stromlos auf Abstandshaltern. Orientieren Sie die 40-polige Stiftleiste an Pin 1 (quadratisches 3V3-Lötpad an der SD-Kartenseite; Außenreihe ist 5V).",
      piMountChecks: [
        "5-V-USB-C- und 24-V-Netzteile sind ausgesteckt",
        "Alle Platinen sitzen isoliert auf Abstandshaltern",
        "Pin 1 (3V3, innen an der SD-Kartenecke) eindeutig erkannt",
      ],
      piI2cTitle: "4-adrigen I²C-Bus durchschleifen & Adressen setzen",
      piI2cBody:
        "Verbinden Sie Pin 1 (3V3), Pin 6 (GND), Pin 3 (GPIO2 · SDA) und Pin 5 (GPIO3 · SCL) mit allen I²C-Platinen. Bei mehreren gleichen Modulen ADDR bzw. A0–A2 wie unten angegeben brücken.",
      piOwTitle: "1-Wire-Temperaturfühler & 4,7-kΩ-Pull-up anklemmen",
      piOwBody:
        "Schließen Sie alle DS18B20-Fühler parallel an Pin 17 (3V3, rot), Pin 7 (GPIO4, gelb/Daten) und Pin 9 (GND, schwarz) an. Setzen Sie einen 4,7-kΩ-Widerstand zwischen 3V3 und GPIO4.",
      piAiTitle: "4–20-mA-Sensoren mit 150-Ω-Shunt verdrahten",
      piAiBody:
        "Setzen Sie je Kanal einen 150-Ω-0,1%-Widerstand direkt zwischen ADS1115-Eingang (A0–A3) und GND (wandelt 4–20 mA in 0,60–3,00 V). +24 V an Sensor+, Sensor- an Ax und 24-V-0V mit GND verbinden.",
      piRelayTitle: "Schaltausgänge (Relais) & Rückmeldungen verdrahten",
      piRelayBody:
        "Führen Sie jeden Digitalausgang auf den Opto-Relaiseingang (INx) und schalten Sie die Last über COM und NO galvanisch getrennt vom Pi. 24-V-Rückmeldungen über Opto-Eingänge anschließen.",
      piAoTitle: "0–10-V-Steuerausgänge für Antriebe & Ventile",
      piAoBody:
        "Verbinden Sie den PWM-zu-0–10-V-Wandler (Pin 12 / 33) bzw. MCP4728-DAC-Kanal mit dem 0–10-V+-Eingang des Reglers und AGND mit dessen Bezugsmasse.",
      revpiRailTitle: "Module auf 35-mm-Hutschiene rasten & PiBridge stecken",
      revpiRailBody:
        "Rasten Sie das KUNBUS-RevPi-Basisgerät und die I/O-Module von links nach rechts in der unten gezeigten Reihenfolge auf. Drücken Sie die oberen PiBridge-Stecker senkrecht bis zum Einrasten ein.",
      revpiPowerTitle: "24-V-DC-Versorgung & Funktionserde (X4) anschließen",
      revpiPowerBody:
        "Verdrahten Sie bei ausgeschaltetem Netzteil +24 V, 0 V und Funktionserde (FE) am unteren X4-Stecker des Basisgeräts sowie die 24-V-/0-V-Feldversorgung der DIO/DO/DI-Module.",
      revpiPowerChecks: [
        "24-V-DC-Netzteil / Sicherung ist ausgeschaltet",
        "X4-Stecker belegt: Pin 1 = +24 V, Pin 2 = 0 V, Pin 4 = FE (Erde)",
        "Feldversorgung der I/O-Module an 24 V / 0 V angeschlossen",
      ],
      revpiDioTitle: "Digitalausgänge (über Koppelrelais) & Eingänge anklemmen",
      revpiDioBody:
        "Steuern Sie von jedem Ausgang O_n / DIO die Spule (A1/A2) eines Hutschienen-Koppelrelais an und schalten Sie die Last über 11/14. 24-V-Rückmeldungen auf die Eingänge I_n legen.",
      revpiAnalogTitle: "4–20-mA-Messschleifen & 0–10-V-Aktoren verdrahten",
      revpiAnalogBody:
        "Führen Sie 2-Draht-4–20-mA-Sensoren von +24 V auf AI_n+ und AI_n- auf 0 V (Strommessung in piCtory / AIO-Brücke). Verbinden Sie 0–10-V-Antriebe mit AO_n und GND.",
      revpiPt100Title: "3-Leiter-Pt100-Temperaturfühler anschließen",
      revpiPt100Body:
        "Klemmen Sie jeden 3-Leiter-Pt100-Fühler an den RTD-Kanal des RevPi AIO (Speise-, Messkompensations- und Rückleiter). Bei 2-Leiter-Fühlern Speise- und Kompensationsklemme brücken.",
      loopTitle: "Prüfen, einschalten & Bioversee Loop-Check starten",
      loopBody:
        "Prüfen Sie alle Klemmen auf festen Sitz und Spannungen per Multimeter. Senden Sie danach den Plan in Bioversee und testen Sie jeden Kanal im Loop-Check vor der Freigabe.",
      loopChecks: [
        "Zugprobe an allen Klemmen; keine offenen Litzen oder Kurzschlüsse",
        "Versorgung einschalten, grüne Status-LED und Online-Status prüfen",
        "In Bioversee „Verdrahtung senden“ klicken und Messwerte prüfen",
        "Jeden Aktor per „Test“ (5 s) prüfen, bevor der Plan aktiv geschaltet wird",
      ],
    },
  },
  hu: {
    kicker: "ÖSSZESZERELÉSI ÉS BEKÖTÉSI ÚTMUTATÓ",
    coverTitle: "Lépésről lépésre hardver-bekötési segédlet",
    channelsBadge: (n) => `${n} CSATORNA`,
    safetyTitle: "MIELŐTT ELKEZDED",
    safetyPower: "Tartsd kihúzva az 5 V-os és 24 V-os tápot, amíg minden kötést le nem ellenőriztél.",
    safetyStrip: "Csupaszíts 6–7 mm-t, és használj érvéghüvelyt a csavaros sorkapcsokhoz.",
    safetyIsolate: "Szivattyút, fűtőt és szelepet mindig relén át kapcsolj — soha ne 3,3 V-os lábról.",
    toolsLabel: "SZERSZÁMOK",
    toolsList: "2,5 mm csavarhúzó · blankoló · multiméter",
    heroCaption: "0. ÁBRA · VEZÉRLŐ ÉS I/O ÁTTEKINTÉS AZ ÜZEMEDHEZ",
    partsTitle: "A TERVBEN SZEREPLŐ ALKATRÉSZEK ÉS MODULOK",
    partsAddBadge: (n) => `+${n} beszerzendő`,
    connectionsInStep: "BEKÖTÉSEK EBBEN A LÉPÉSBEN",
    checksInStep: "SZERELÉSI ELLENŐRZÉS",
    moreOnChecklist: (n) => `+${n} további csatorna az utolsó oldali összesítő listán`,
    masterTitle: "Teljes sorkapocs- és Loop Check ellenőrzőlap",
    masterLede:
      "Pipáld ki az egyes vezetőket meghúzás után, majd éles üzem előtt ellenőrizd az élő értékeket és az 5 másodperces kimeneti tesztet a Bioversee-ben.",
    colDone: "OK",
    colTerminal: "Kivezetés",
    colType: "Típus",
    colUnit: "Egység",
    colSignal: "Jel",
    colSymbol: "Csatornanév",
    notesTitle: "Beüzemelési megjegyzések",
    footerDoc: "Bioversee Hardver Útmutató",
    pageOf: (c, t) => `${c} / ${t}. oldal`,
    steps: {
      piMountTitle: "Panelek rögzítése és az 1-es láb megkeresése (áramtalanítva)",
      piMountBody:
        "Rögzítsd a Raspberry Pi-t és a bővítőpaneleket távtartókra kihúzott 5 V-os USB-C tápkábel mellett. Azonosítsd az 1-es lábat a 40 tűs tüskesoron (négyzetes 3V3 forrpont az SD-kártya felőli belső sarkon).",
      piMountChecks: [
        "Az 5 V-os USB-C és a 24 V-os tápegység ki van húzva",
        "Minden panel szigetelt távtartón áll, fémfelülettől távol",
        "Az 1-es láb (3V3, belső SD-kártya sarok) beazonosítva",
      ],
      piI2cTitle: "4 eres I²C busz felfűzése és címek beállítása",
      piI2cBody:
        "Kösd össze a Pi 1-es (3V3), 6-os (GND), 3-as (GPIO2 · SDA) és 5-ös (GPIO3 · SCL) lábát minden I²C modullal. Több azonos panel esetén az ADDR / A0–A2 lábakat az alábbiak szerint kösd be.",
      piOwTitle: "1-Wire hőmérséklet-szondák és 4,7 kΩ felhúzó ellenállás",
      piOwBody:
        "Kösd párhuzamosan a DS18B20 szondákat a 17-es (3V3, piros), 7-es (GPIO4, sárga/adat) és 9-es (GND, fekete) lábra. Helyezz egy 4,7 kΩ-os ellenállást a 3V3 és a GPIO4 közé.",
      piAiTitle: "4–20 mA szenzorok bekötése 150 Ω söntellenállással",
      piAiBody:
        "Köss csatornánként egy 150 Ω 0,1%-os ellenállást közvetlenül az ADS1115 bemenet (A0–A3) és a GND közé (0,60–3,00 V tartomány). A +24 V megy a Szenzor+ ágra, Szenzor- az Ax-re, a 24 V 0V pedig a GND-re.",
      piRelayTitle: "Kapcsolt beavatkozók (relék) és digitális bemenetek",
      piRelayBody:
        "Vezesd a digitális kimeneteket az optoleválasztott relépanel bemeneteire (INx), a szivattyú/szelep tápját pedig a COM és NO kapcsokon át kapcsold. A 24 V-os visszajelzéseket optobemeneten át fogadd.",
      piAoTitle: "0–10 V analóg fordulatszám- és szelepvezérlés",
      piAoBody:
        "Kösd a PWM–0–10 V átalakító (12-es / 33-as láb) vagy az MCP4728 DAC kimenetét a hajtás 0–10 V+ vezérlőbemenetére, az AGND-t pedig a jelreferencia földre.",
      revpiRailTitle: "Modulok felpattintása 35 mm-es DIN-sínre és PiBridge",
      revpiRailBody:
        "Pattintsd fel a KUNBUS RevPi alapgépet és az I/O modulokat balról jobbra az alábbi sorrendben. Nyomd a felső PiBridge U-csatlakozókat függőlegesen a helyükre kattanásig.",
      revpiPowerTitle: "24 V DC tápellátás és funkcionális föld (X4) bekötése",
      revpiPowerBody:
        "Lekapcsolt tápegység mellett kösd be a +24 V, 0 V és FE (föld) vezetőket a RevPi alsó X4 csatlakozójába, valamint lásd el 24 V / 0 V mezőtáppal a DIO/DO/DI modulokat.",
      revpiPowerChecks: [
        "A 24 V DC tápegység / kismegszakító lekapcsolt állapotban van",
        "RevPi X4 bekötve: 1 = +24 V, 2 = 0 V, 4 = FE (védő-/funkcionális föld)",
        "Az I/O modulok mezőtáp-csatlakozói 24 V / 0 V sínre kötve",
      ],
      revpiDioTitle: "Digitális kimenetek (közbenső relével) és bemenetek",
      revpiDioBody:
        "Minden O_n / DIO kimenetről DIN-sínes közbenső relé tekercsét (A1/A2) hajtsd meg, a terhelést pedig a 11/14 érintkezőkön át kapcsold. A 24 V-os visszajelzéseket az I_n bemenetekre kösd.",
      revpiAnalogTitle: "4–20 mA távadók és 0–10 V beavatkozók bekötése",
      revpiAnalogBody:
        "A 2 vezetékes 4–20 mA szenzorokat +24 V-ról az AI_n+ kapocsra, az AI_n- kapcsot pedig 0 V-ra kösd (árammérés piCtory-ban / AIO átkötés). A 0–10 V-os hajtásokat az AO_n és GND pontokra kösd.",
      revpiPt100Title: "3 vezetékes Pt100 hőmérséklet-szondák bekötése",
      revpiPt100Body:
        "Kösd a 3 vezetékes Pt100 érzékelőket a RevPi AIO RTD csatornáira (gerjesztő, kompenzáló és visszatérő ág). 2 vezetékes szondánál rövid átkötés szükséges a kompenzáló kapocsra.",
      loopTitle: "Ellenőrzés, bekapcsolás és Bioversee Loop Check",
      loopBody:
        "Húzáspróbával és multiméterrel ellenőrizz minden kapcsot bekapcsolás előtt. Küldd el a bekötést a Bioversee-ben, és a Loop Check felületen teszteld a csatornákat élesítés előtt.",
      loopChecks: [
        "Húzáspróba minden sorkapcson; nincs kilógó rézszál vagy zárlat",
        "Táp bekapcsolása, zöld állapotjelző LED és Online jelzés ellenőrzése",
        "„Bekötés küldése” a Bioversee-ben, élő szenzorértékek ellenőrzése",
        "5 mp-es „Teszt” minden kimeneten a vezérlési terv élesítése előtt",
      ],
    },
  },
};
