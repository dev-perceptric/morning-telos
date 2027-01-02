// Every other app on Composio. Written by scripts/fetch_catalog.mjs from Composio's public docs: don't edit it by hand.
// Nobody on our side has tried these one by one, so they carry a Beta label and follow the strictest rules (kindOf in
// actions.ts, and act in appAction.ts). Data only, shared with the browser, so each app is one short line:
// toolkit|name|group|how it signs in (click: Composio's own app, self: an app that registers itself, key, bearer and
// basic: the owner's own key or password on Composio's page, ours: needs an app of ours first).

import type { AppGroup } from "./catalog.ts";
import type { ComposioTool, Scheme } from "./composio.ts";

export type BetaApp = ComposioTool & { name: string; group: AppGroup };

const SIGN_IN: Readonly<Record<string, { scheme: Scheme; managed: boolean }>> = {
  click: { scheme: "OAUTH2", managed: true },
  self: { scheme: "DCR_OAUTH", managed: true },
  key: { scheme: "API_KEY", managed: false },
  bearer: { scheme: "BEARER_TOKEN", managed: false },
  basic: { scheme: "BASIC", managed: false },
  ours: { scheme: "OAUTH2", managed: false },
};

const ROWS = `
0codekit|0CodeKit|code|key
0xarchive|0xArchive|data|key
1clickwebsite_mcp|1ClickWebsite|design|self
_21risk|21risk|data|key
21st_mcp|21st|projects|self
_2chat|2chat|chat|key
2slides_mcp|2Slides|ai|self
3gppscout_mcp|3GPP Scout|meetings|self
44api|44API|books|key
7shifts|7shifts|people|key
_8090|8090|ai|key
_8x8_connect|8x8 Contact Center and Work|chat|key
a1lane_mcp|A1 Lane|calendar|self
a7s_mcp|A7s|marketing|self
ably|Ably|code|key
abstract|Abstract|code|key
abuselpdb|AbuseIPDB|code|key
abyssale|Abyssale|design|key
accredible_certificates|Accredible certificates|forms|key
acculynx|Acculynx|crm|key
accu_weather|AccuWeather|data|key
active_campaign|ActiveCampaign|marketing|key
active_merge|ActiveMerge|files|key
active_trail|ActiveTrail|marketing|key
activitysmith_mcp|ActivitySmith|other|self
acuity_scheduling|Acuity Scheduling|calendar|basic
ada|Ada|support|key
adafruit_io|Adafruit IO|code|key
adal_cloud_mcp|Adal Cloud|code|self
addressfinder|Addressfinder|code|key
addresszen|Addresszen|code|key
adgence_mcp|Adgence|data|self
admakeai|AdMakeAI|ai|key
adobe_acrobat_sign|Adobe Acrobat Sign|files|ours
adobe_marketing_agent_mcp|Adobe Marketing Agent|marketing|self
adrapid|Adrapid|design|key
adroll|AdRoll|marketing|ours
adtraction|Adtraction|marketing|key
advizion_mcp|AdVizion|marketing|self
adyntel|Adyntel|ads|key
aeviamodeler_mcp|Aevia Modeler|data|self
affinda|Affinda|files|key
affinity|Affinity|crm|key
aftership|AfterShip|sell|key
agencyhandy_mcp|Agency Handy|sell|self
agencyzoom|AgencyZoom|crm|key
agent_mail|Agent Mail|marketing|key
agent37|Agent37|ai|key
agenticblue_mcp|Agentic Blue|people|self
agenticpost_mcp|AgenticPost|marketing|self
agentphone|AgentPhone|chat|key
agentql|Agentql|ai|key
agenty|Agenty|data|key
agile_crm|Agile CRM|crm|key
agiled|Agiled|crm|key
agility_cms|Agility CMS|design|key
aginera_mcp|Aginera|calendar|self
aha|Aha!|projects|ours
ahrefs|Ahrefs|marketing|key
ai_ark|AI Ark|people|key
ai_ml_api|AI/ML API|ai|key
aikido|Aikido Security|code|ours
aimfox|Aimfox|marketing|key
aimtell|AimTell|chat|key
airbridge_mcp|Airbridge|ai|self
airops_mcp|AirOps|marketing|self
airparser|Airparser|files|key
airtop|Airtop|data|key
airwallex|Airwallex|sell|key
aistlabs_mcp|AISTLabs|marketing|self
aistoryhub_co_mcp|AIStoryHub|files|self
aivoov|Aivoov|ai|key
aiwings_mcp|AiWings|design|self
akkrudata_mcp|AkkruData|forms|self
akta|Akta|crm|key
alchemy|Alchemy|code|key
alexein_ai_mcp|Alexein AI|data|self
algodocs|Algodocs|ai|key
algolia|Algolia|code|key
algomo_mcp|Algomo|crm|self
alion|Alion|data|key
all_images_ai|All Images AI|ai|key
alleads_mcp|alleads|data|self
allmodels|AllModels|ai|key
alpaca|Alpaca|sell|key
alpha_vantage|Alpha Vantage|data|key
alphaxiv_mcp|alphaXiv|files|self
alpic_mcp|Alpic|projects|self
altoviz|Altoviz|books|key
alttext_ai|AltText.ai|ai|key
alt_text_lab|AltTextLab|ai|key
alwen_mcp|Alwen|ai|self
amara|Amara|design|key
amazing_marvin|Amazing Marvin|projects|key
amazon_connect|Amazon Connect|support|key
amazon_workspaces|Amazon WorkSpaces|code|key
ambee|Ambee|data|key
ambient_weather|Ambient Weather|code|key
ambiguous_mcp|Ambiguous|crm|key
amcards|Amcards|marketing|key
amelia|Amelia|ai|ours
amplitude|Amplitude|data|key
anakin_io|Anakin|data|key
anam_mcp|Anam|meetings|self
anaplan|Anaplan|data|ours
anchor_browser|Anchor Browser|ai|key
android_texter|Android Texter|chat|key
announcekit_mcp|AnnounceKit|projects|self
annsa_mcp|Annsa|other|self
anonyflow|Anonyflow|code|key
anrok|Anrok|books|key
anthropic_administrator|Anthropic Administrator|ai|key
anyapi|AnyAPI|code|key
any_db|AnyDB|data|key
anyuse_mcp|Anyuse|projects|self
apatero_mcp|Apatero|marketing|self
apexverify|ApexVerify|crm|key
api_labz|API Labz|ai|key
api_ninjas|API Ninjas|code|key
api_sports|API-Sports|code|key
api_bible|API.Bible|code|key
api2pdf|API2PDF|files|key
apiant_mcp|Apiant|data|self
apiflash|Apiflash|design|key
apiframe|Apiframe|ai|key
apify|Apify|data|key
apilio|Apilio|code|key
apipie_ai|APIpie AI|ai|key
apitemplate_io|Apitemplate|files|key
apiverve|Apiverve|code|key
apollo|Apollo|crm|key
appcircle|Appcircle|code|key
appdrag|AppDrag|code|key
appfollow|AppFollow|marketing|key
apphandoff_mcp|AppHandoff|projects|self
appointo|Appointo|calendar|key
appsdash_mcp|Appsdash|data|self
apptivegrid|ApptiveGrid|data|key
appveyor|Appveyor|code|key
appwrite_mcp|Appwrite|projects|self
archome_mcp|Archome AI|design|self
arcjet_mcp|Arcjet|other|self
arena|Are.na|files|key
arize_ax|Arize AX|ai|key
artificial_analysis|Artificial Analysis|ai|key
aryn|Aryn|files|key
ascora|Ascora|crm|key
ashby|Ashby|people|key
asin_data_api|ASIN Data API|sell|key
askline_mcp|Askline|marketing|self
aspect_workforce|Aspect Workforce|people|key
assembled|Assembled|people|key
assemblyai|AssemblyAI|ai|key
astica_ai|Astica AI|ai|key
astro_engine_mcp|Astro Engine|crm|self
async_interview|Async Interview|people|key
athenahealth|athenahealth|data|ours
athenahq_mcp|AthenaHQ|marketing|self
atlaso_mcp|Atlaso|projects|self
atlassian_mcp|Atlassian|projects|self
atlier_mcp|Atlier|projects|self
audd|AudD|design|key
audioscrape_mcp|Audioscrape|meetings|self
audo_mcp|Audo|design|self
corehost_game_servers_mcp|Australian Game Server Hosting with Low Ping|code|self
auth0|Auth0|code|ours
autobound|Autobound|ai|key
autom|Autom|data|key
autotask|Autotask PSA|crm|key
avaza|Avaza|projects|key
aviationstack|AviationStack|calendar|key
aviato|Aviato|crm|key
avoma|Avoma|ai|key
aweber|AWeber|marketing|ours
axiom_mcp|Axiom|data|self
ayhire_mcp|AyHire|people|self
ayrshare|Ayrshare|marketing|key
azure_blob_storage|Azure Blob Storage|files|ours
azure_devops|Azure DevOps|code|basic
azure_monitor_activity_log|Azure Monitor Activity Log|code|ours
azure_resource_manager|Azure Resource Manager|code|ours
azure_sql|Azure SQL|data|ours
backendless|Backendless|code|key
balancos_mcp|Balanços.AI|data|self
bamboohr|BambooHR|people|key
bankconv|BankConv|books|key
bannerbear|Bannerbear|design|key
bannerbite|Bannerbite|design|key
baremetrics|Baremetrics|data|key
bart|Bart|code|key
baselinker|Baselinker|sell|key
baserow|Baserow|data|key
basin|Basin|forms|key
bassethound_mcp|Bassethound|code|self
b_tir_mcp|Bâtir à Rabais|sell|self
beach_day_api|Beach Day API|data|key
beaconchain|beaconcha.in|data|key
beaconstac|Beaconstac|marketing|key
beamer|Beamer|chat|key
beatapi|BeatAPI|ai|key
beatra_mcp|Beatra|design|self
beatview_mcp|Beatview|people|self
beehiiv|Beehiiv|marketing|key
beeminder|Beeminder|projects|key
benchlm_data_mcp|BenchLM Data|ai|self
benchmark_email|Benchmark Email|marketing|key
bentley_itwin|Bentley iTwin Platform|projects|ours
benzinga|Benzinga|data|key
bestbuy|Bestbuy|sell|key
betaseries_mcp|BetaSeries|design|self
better_proposals|Better Proposals|books|key
better_stack|Better Stack|code|key
betteranalyst_mcp|BetterAnalyst|books|self
bettercontact|Bettercontact|crm|key
bewary__scam__phishing_and_fraud_detection_mcp|Bewary: scam, phishing and fraud detection|sell|self
bexio|bexio|books|bearer
bidsketch|Bidsketch|books|key
bigcommerce|BigCommerce|sell|key
bigdata_com_mcp|Bigdata.com|meetings|key
big_data_cloud|BigDataCloud|code|key
bigmailer|Bigmailer|marketing|key
bigml|Bigml|ai|key
bigpicture_io|BigPicture.io|data|key
bika|Bika.ai|data|key
billingmart_mcp|BillingMart|books|self
billsby|Billsby|sell|key
bing_webmaster_tools|Bing Webmaster Tools|data|key
bird_mcp|Bird|projects|self
birdie_mcp|Birdie|code|self
bitly|Bitly|marketing|key
bitquery|Bitquery|data|key
bfl|Black Forest Labs|ai|key
blackboard|Blackboard|forms|ours
bland_ai|Bland AI|ai|key
blazemeter|Blazemeter|code|basic
bleemeo_mcp|Bleemeo|forms|self
blindpay|BlindPay|sell|key
blipsmith_mcp|Blipsmith|data|self
blitz_api|Blitz API|crm|key
blocknative|Blocknative|code|key
blooio|Blooio|chat|key
bluepillow|Blue Pillow Hotels & Stays|ai|key
bluebarry|Bluebarry|data|key
bluebox_mcp|Bluebox|ai|self
bluefox_email|BlueFox Email|marketing|key
bluemetal_mcp|BlueMetal|other|self
boards_mcp|Boards|projects|self
bolna|Bolna|ai|key
boloforms|Boloforms|files|key
boltclaw_mcp|Bolt Claw|crm|self
bolt_iot|Bolt Iot|code|key
bonsai|Bonsai|data|basic
bookingmood|Bookingmood|calendar|key
booqable|Booqable|calendar|key
boost_ai|boost.ai|ai|ours
bootkey_mcp|Bootkey|ai|self
borneo|Borneo|code|key
bota_mcp|Bota|meetings|self
botbaba|Botbaba|ai|key
botdog|Botdog|crm|key
botmape|BotMape|ai|key
botpenguin|BotPenguin|ai|key
botpress|Botpress|ai|key
botsonic|Botsonic|ai|key
botstar|Botstar|ai|key
botster|Botster|ai|key
bouncer|Bouncer|crm|key
bouncify|Bouncify|crm|key
boxcompute_mcp|BoxCompute|code|self
boxhero|Boxhero|projects|key
brainattic_mcp|Brainattic|projects|self
brain_graph|BrainGraph|ai|key
braintrust|Braintrust|ai|key
braiv_mcp|Braiv|meetings|self
branddock_mcp|Branddock|marketing|self
brandfetch|Brandfetch|crm|key
brave_search|Brave Search|code|key
braze|Braze|marketing|key
bread_butter|Bread & Butter|marketing|key
breathehr|Breathe HR|people|key
breeze|Breeze|projects|key
breezy_hr|Breezy Hr|people|key
brevo|Brevo|marketing|key
brex|Brex|books|key
brightdata|Bright Data|data|key
brilliant_directories|Brilliant Directories|design|key
browseai|Browse AI|data|key
browser_use|Browser Use|data|key
browseract|BrowserAct|data|key
browserbase_tool|Browserbase|data|key
browserless|Browserless|data|key
bsc_designer|BSC Designer|data|key
btcpay_server|BTCPay Server|sell|key
bubble|Bubble|design|key
bublate_mcp|Bublate|files|self
buddy_works|Buddy.Works|code|bearer
buffer|Buffer|books|ours
bug_recorder|Bug Recorder|code|key
bugbug|Bugbug|code|key
bugherd|Bugherd|projects|key
bugsnag|Bugsnag|code|key
builder_io|Builder.io|design|key
buildkite|Buildkite|code|key
builtwith|BuiltWith|data|key
bulk_email_checker|Bulk Email Checker|marketing|key
bulkpublish|BulkPublish|marketing|key
bulktranscripts_youtube_mcp|BulkTranscripts YouTube|sell|self
bullhorn|Bullhorn Recruitment Cloud|people|ours
bunnycdn|BunnyCDN|code|key
buzzberg_mcp|Buzzberg|data|self
buzzsearch_mcp|BuzzSearch|marketing|self
byteforms|Byteforms|forms|key
byte_plus_ark|BytePlus Ark|ai|key
cabinpanda|Cabinpanda|forms|key
cacoo|Cacoo|design|key
cactus_mcp|Cactus|support|self
calabrio_one|Calabrio ONE|people|key
calendarhero|CalendarHero|calendar|key
callback24|Callback24|chat|key
callerapi|Callerapi|chat|key
calligraphy_maker_by_studio99_mcp|Calligraphy Maker by Studio99|design|self
callingly|Callingly|chat|key
callonthego|CallOnTheGo|chat|key
callpage|Callpage|chat|key
callrail|CallRail|chat|key
camb_ai|Camb.AI|ai|key
camino_ai_mcp|Camino AI|data|self
campaign_cleaner|Campaign Cleaner|marketing|key
campayn|Campayn|marketing|key
candid_mcp|Candid|files|self
canny|Canny|projects|key
canvas|Canvas|forms|key
capsolver|CapSolver|code|key
captions|Captions|ai|key
capturekit|CaptureKit|code|key
capy|Capy|ai|key
carbon_voice_mcp|Carbon Voice|ai|self
carbone|Carbone|files|key
cardboard_mcp|Cardboard|projects|self
cardclan|CardClan|marketing|key
cardly|Cardly|marketing|key
carsxe|CarsXE|code|key
carta|Carta|books|ours
cartesia|Cartesia|ai|key
cashfree_payments_mcp|Cashfree|sell|self
castingwords|Castingwords|ai|key
castopia_mcp|Castopia|ads|self
cats|Cats|design|key
cb_insights|CB Insights|data|key
cdbx_mcp|cdbx|files|self
cdr_platform|Cdr Platform|code|key
celesto_mcp|Celesto|other|self
celigo|Celigo|code|key
census_bureau|Census Bureau|data|key
centralsource_mcp|CentralSource|files|self
centralstationcrm|CentralStationCRM|crm|key
ceramic|Ceramic|data|key
certifier|Certifier|files|key
certscore_mcp|CertScore|data|self
cert_seal|CertSeal|files|key
cezanne_hr|CezanneHR|people|ours
chameleon|Chameleon|marketing|key
channel3|Channel3|sell|key
charla|Charla|chat|key
chartly|Chartly|design|key
chartmogul|ChartMogul|data|key
chaser|Chaser|books|key
chatbotkit|Chatbotkit|ai|key
chatfai|Chatfai|ai|key
chatforma|Chatforma|ai|key
chatfuel_mcp|Chatfuel|ai|self
chatwork|Chatwork|chat|key
check_cherry|Check Cherry|crm|key
checkflow|CheckFlow|projects|key
checkvist|Checkvist|projects|key
chmeetings|Chmeetings|forms|key
cincopa|Cincopa|design|key
circleback_mcp|Circleback|meetings|self
circleci|CircleCI|code|key
circuit_mcp|circuit|data|self
claid_ai|Claid.ai|design|key
clarify_mcp|Clarify|crm|self
classmarker|Classmarker|forms|key
clay|Clay|crm|key
cleanvoice_mcp|Cleanvoice|meetings|self
clearout|Clearout|marketing|key
clerkfield|Clerkfield|data|key
cleve_mcp|Cleve|meetings|self
cleverreach|CleverReach|marketing|ours
clickfunnels|ClickFunnels 2.0|marketing|key
clickhouse|ClickHouse|data|basic
clickmeeting|Clickmeeting|meetings|key
clicksend|ClickSend|chat|basic
clientary|Clientary|projects|key
clientify_mcp|Clientify|crm|self
climatiq|Climatiq|data|key
clio_manage|Clio Manage|data|ours
cliperoni_mcp|Cliperoni|meetings|self
clipflux_mcp|ClipFlux|design|self
clockify|Clockify|people|key
cloro|Cloro|ai|key
close|Close|crm|key
cloud_66_mcp|Cloud 66|code|self
cloudcart|Cloudcart|sell|key
cloudconvert|CloudConvert|files|key
cloudflare|Cloudflare|code|key
cloudflare_browser_rendering|Cloudflare Browser Rendering|data|key
cloudflare_containers_mcp|Cloudflare Container|files|self
cloudflare_casb_mcp|Cloudflare One CASB|other|self
cloudinary|Cloudinary|design|key
cloudinary_analysis_mcp|Cloudinary Analysis|projects|self
cloudlayer|Cloudlayer|files|key
cloud_pdf|CloudPDF|files|key
cloudpress|Cloudpress|files|key
cloudsmith|Cloudsmith|code|key
clover|Clover|sell|key
clubofthings_mcp|Club of Things|data|self
clueso_mcp|Clueso|design|self
cnaps_ai_mcp|CNAPS.ai|ai|self
coassemble|Coassemble|forms|key
cockroachdb_mcp|CockroachDB|data|self
coda|Coda|projects|key
codacy|Codacy|code|key
codemagic|Codemagic|code|key
codereadr|Codereadr|code|key
cody|Cody|ai|key
cohere|Cohere|ai|key
coinbase|Coinbase|code|key
coinbase_agents_mcp|Coinbase for Agents|sell|self
coinbase_wallet_mcp|Coinbase Wallet|sell|self
coingecko|CoinGecko|data|key
coinmarketcal|CoinMarketCal|data|key
coinmarketcap|CoinMarketCap|data|key
coinranking|Coinranking|data|key
college_football_data|College Football Data|data|key
colorcraft_mcp|ColorCraft|ai|self
coloring_magic_art_mcp|Coloring Magic Art|files|self
cometapi|CometAPI|ai|key
commcare|CommCare|forms|key
commerce_layer|Commerce Layer|sell|ours
commercetools|commercetools|sell|ours
commercializer_mcp|Commercializer|data|self
common_room_mcp|Common Room|ai|self
company_url_finder|Company URL Finder|crm|key
companycam|CompanyCam|projects|key
companyenrich|CompanyEnrich|crm|key
compdf|ComPDF|files|key
conductor|Conductor|ai|key
configcat|ConfigCat|code|key
connecteam|Connecteam|people|key
connectwise_psa|ConnectWise PSA (Manage)|crm|key
conqueror_mcp|Conqueror|data|self
consensus|Consensus|data|key
constant_contact|Constant Contact|marketing|ours
contactout|ContactOut|crm|key
contacts_plus|Contacts+|crm|ours
contentdrips|Contentdrips|ai|key
contentful_graphql|Contentful Graphql|code|key
contentmaschine_mcp|ContentMaschine|marketing|self
contentroof_mcp|ContentRoof|design|self
contentsquare_mcp|Contentsquare|projects|self
content_studio|ContentStudio|marketing|key
context_dev|Context.dev|data|key
context7_mcp|Context7|code|key
contractbook|Contractbook|files|key
control_d|Control D|code|key
conversion_tools|Conversion Tools|files|key
convertapi|ConvertAPI|files|key
convex|Convex|code|key
conveyor|Conveyor|code|key
convolo_ai|Convolo AI|ai|key
copper|Copper|crm|key
copyleaks|Copyleaks|ai|key
coresignal|Coresignal|ai|key
corpoapi|CorpoAPI|data|key
corrently|Corrently|data|key
corridome_mcp|Corridome|crm|self
corvio_mcp|Corvio|projects|self
countdown_api|Countdown API|sell|key
coupa|Coupa|books|ours
court_rules_mcp|Court Rules|data|self
cradl_ai|Cradl AI|files|ours
craft_mcp|Craft|projects|self
craftmypdf|Craftmypdf|files|key
crawl4ai|Crawl4AI|ai|key
crawlbase|Crawlbase|data|key
creatify_mcp|Creatify|ai|self
creative_claw_mcp|Creative Claw|marketing|self
creatomate|Creatomate|design|key
creem|Creem|sell|key
cresva_mcp|Cresva|sell|self
crew_ai|CrewAI|ai|key
crisp|Crisp|support|key
cronly|Cronly|code|key
crossprobe_mcp|Crossprobe|code|self
crowdstrike_falcon|CrowdStrike Falcon|code|ours
crowterminal|CrowTerminal|code|key
crunchbase|Crunchbase|data|key
crustdata|Crustdata|crm|key
csvbox|CSVBox|files|key
cubite_mcp|Cubite|forms|self
cue_decks_mcp|Cue Decks|files|self
cults|Cults|sell|key
curated|Curated|marketing|key
currencyapi|Currencyapi|code|key
currencyscoop|CurrencyScoop|code|key
currents_api|Currents API|code|key
cursor|Cursor|code|key
customerio|Customer.io|marketing|key
customgpt|CustomGPT|ai|key
customjs|Customjs|code|key
cutt_ly|Cutt.ly|marketing|key
cypress_mcp|Cypress|projects|self
d2lbrightspace|D2L Brightspace|forms|ours
dadata_ru|DaData.ru|code|key
daffy|Daffy|sell|key
daily|Daily|meetings|key
dailybot|Dailybot|projects|key
dandex_mcp|Dandex|data|self
datagalactica_mcp|Data Galactica|people|self
data247|Data247|code|key
databox|Databox|data|key
databricks|Databricks|code|key
datadog|Datadog|code|key
dataforb2b|DataForB2B|ai|key
dataforseo|DataForSEO|marketing|basic
datagma|Datagma|data|key
datarobot|DataRobot|ai|key
datascope|Datascope|forms|key
dayonelead_mcp|DayOneLead|crm|self
daytona|Daytona|code|click
dbt_cloud|dbt Cloud|code|bearer
deadline_funnel|Deadline Funnel|marketing|key
debitura|Debitura|books|key
debounce|DeBounce|marketing|key
decagon|Decagon|support|key
deel|Deel|people|ours
deepgram|Deepgram|ai|key
deepimage|DeepImage|ai|key
deepl_mcp|DeepL|files|self
deepseek|DeepSeek|ai|key
delighted|Delighted|forms|key
demio|Demio|crm|key
denser_mcp|Denser|crm|self
deployhq|DeployHQ|code|basic
deputy|Deputy|people|ours
descope|Descope|code|key
descript_mcp|Descript|projects|self
desktime|DeskTime|people|key
details_mcp|Details|design|self
detrack|Detrack|code|key
deutero_mcp|Deutero|people|self
devto|DEV Community|code|key
devcycle_mcp|DevCycle|other|self
deviantart|DeviantArt|design|ours
devin_mcp|Devin|files|key
devolens|Devolens / Cryptolens|code|key
dexcom|Dexcom|forms|ours
dexio_mcp|Dexio|files|self
dialmycalls|Dialmycalls|chat|key
dialogflow_cx|Dialogflow CX|ai|ours
dictionary_api|Dictionary Api|forms|key
didit|Didit|code|key
diffbot|Diffbot|data|key
dify|Dify|ai|key
digicert|Digicert|code|key
digital_humani|Digital Humani|code|key
digital_ocean|DigitalOcean|code|key
discogs|Discogs|data|key
disqus|Disqus|books|ours
distilla_mcp|Distilla|forms|self
district_mcp|District|sell|self
dnsfilter|Dnsfilter|code|key
docamatic|Docamatic|files|key
docker_hub|Docker Hub|code|key
docmosis|Docmosis|files|key
docnify|Docnify|files|key
docparser|Docparser|files|key
docraptor|DocRaptor|code|key
docsautomator|Docsautomator|files|key
docsbot_ai|DocsBot AI|ai|key
docsumo|Docsumo|files|key
docugenerate|DocuGenerate|files|key
documenso|Documenso|files|key
documentero|Documentero|files|key
documint|Documint|files|key
docupilot|Docupilot|files|key
docupipe|DocuPipe|ai|key
docupost|DocuPost|files|key
docupotion|DocuPotion|files|key
docuseal|DocuSeal|files|key
docusign|Docusign|files|ours
domotz_mcp|Domotz|code|key
donately|Donately|sell|key
donethat_mcp|DoneThat|projects|self
doppler|Doppler|code|key
doppler_marketing_automation|Doppler Marketing Automation|marketing|key
dotpad_mcp|Dotpad|projects|self
dotsimple|Dotsimple|marketing|key
dovetail|Dovetail|data|key
dpd2|Dpd2|sell|key
draftable|Draftable|files|key
dreamstudio|Dreamstudio|ai|key
dribbble|Dribbble|design|ours
dripcel|Dripcel|marketing|key
dromo|Dromo|files|key
dropbox_sign|Dropbox Sign|files|key
dropleads|Dropleads|ai|key
druckling_mcp|Druckling|files|self
dryos_mcp|Dryos|projects|self
dungeon_fighter_online|Dungeon Fighter Online|other|key
duply|Duply|design|key
dwolla|Dwolla|sell|ours
dynamicdocumentapi_mcp|Dynamic Document API|books|self
dynamic_mockups|Dynamic Mockups|design|key
dynapictures|Dynapictures|design|key
dynatrace|Dynatrace|data|ours
dynosend|Dynosend|marketing|key
e2b|E2B|code|key
eagle_doc|Eagle doc|ai|key
earningsfeed_mcp|Earnings Feed|data|self
easy_email_verification|Easy Email Verification|marketing|key
easykanban_mcp|EasyKanban|projects|self
ebay|eBay|sell|ours
echtpost|Echtpost|files|key
ecologi|Ecologi|forms|key
eden_ai|Eden AI|ai|key
edengen_mcp|Eden Gen|projects|self
edgaze_mcp|Edgaze|data|self
edrone_mcp|edrone|sell|self
educaplay_mcp|Educaplay|forms|self
edworking|Edworking|projects|key
egnyte|Egnyte|files|ours
elai|Elai|ai|key
elastic_email|Elastic Email|marketing|key
elasticsearch|Elasticsearch|data|key
elead|Elead|crm|ours
electricity_maps|Electricity Maps|data|key
eledo|Eledo PDF|files|key
elevenlabs|ElevenLabs|ai|key
elevenreader|Elevenreader|ai|key
elfa_mcp|Elfa|forms|self
elfsight_mcp|Elfsight|projects|self
elorus|Elorus|books|key
emailable|Emailable|marketing|key
emaillistverify|Emaillistverify|marketing|key
emailoctopus|EmailOctopus|marketing|key
emailvalidation|Emailvalidation|marketing|key
emelia|Emelia|marketing|key
encodian|Encodian|files|key
endorsal|Endorsal|marketing|key
enforcedflow|EnforcedFlow|crm|key
engage|Engage|marketing|basic
engage_platform|Engage Platform|marketing|key
enginemailer|Enginemailer|marketing|key
getengram_mcp|Engram|data|self
enhancv_mcp|Enhancv|data|self
enigma|Enigma|data|key
enrich|Enrich|ai|key
enrich_layer|Enrich Layer|crm|key
eodhd_apis|EODHD APIs|data|key
eonik_mcp|eonik|marketing|self
epic_games|Epic Games|sell|ours
equip_dash|EquipDash|calendar|key
era_context_mcp|Era Context|forms|self
eranol|Eranol|design|key
eraser_mcp|Eraser|projects|self
erpnext|Erpnext|books|key
esignatures|eSignatures|files|key
esignatures_io|eSignatures.io|files|key
espocrm|Espocrm|crm|key
esputnik|Esputnik|marketing|key
etermin|Etermin|calendar|key
etherscan|Etherscan|code|key
etincel_mcp|Etincel|ai|self
eulerpool|Eulerpool|data|key
evaboot_mcp|Evaboot|crm|self
evenium|Evenium|forms|key
eventee|Eventee|forms|key
eventory_mcp|Eventory|data|self
eventzilla|Eventzilla|forms|key
everbee_mcp|EverBee|data|self
everhour|Everhour|people|key
evermont_mcp|Evermont|forms|self
evernote_mcp|Evernote|projects|self
eversign|Eversign|files|key
everway_mcp|Everway|other|self
everyn_mcp|Everyn|data|self
everypage_mcp|EveryPage|files|self
evolink_mcp|EvoLink|design|self
evonx_mcp|EvonX|other|self
evre_mcp|EVRE|other|self
exa|Exa|data|key
beexcellent_mcp|Excellent|crm|self
exceptionless|Exceptionless|code|key
exist|Exist|data|click
explorium|Explorium|ai|key
expo_mcp|Expo|sell|self
expofp|Expofp|forms|key
extend_mcp|Extend|forms|self
extracta_ai|Extracta.ai|ai|key
extrovert|Extrovert|ai|key
fabeo_mcp|Fabeo|marketing|self
faceup|Faceup|support|key
fairing|Fairing|forms|key
fairvalid|FairValid|marketing|key
faithgpt_mcp|FaithGPT|other|self
fal_ai|Fal.ai|ai|key
faraday|Faraday|ai|key
feathery|Feathery|forms|key
feedbear|FeedBear|projects|key
fellow_ai_mcp|Fellow.ai|meetings|self
felt|Felt|code|key
fenbs_mcp|Fenbs|projects|self
fever_mcp|Fever|forms|self
fiber|Fiber|people|key
fibery|Fibery|projects|key
fidel_api|Fidel API|code|key
fieldroutes|FieldRoutes (PestRoutes)|crm|key
fiken|Fiken|books|ours
files_com|Files.com|files|key
fileshape_mcp|Fileshape|files|self
filetopdf|FileToPDF.dev|files|key
fillout_forms|Fillout Forms|forms|key
filmeeai_mcp|FilmeeAi|design|self
finage|Finage|data|key
financial_datasets_ai|Financial Datasets|data|key
financial_datasets_ai_mcp|Financial Datasets AI|data|self
findip_mcp|Findip|data|self
findlocal_mcp|FindLocal|forms|self
findymail|Findymail|crm|key
fineguide_mcp|FineGuide|crm|self
finerworks|Finerworks|sell|key
fingertip|Fingertip|design|key
finlight|Finlight|data|key
finmei|Finmei|books|key
finmo|Finmo|sell|key
finnhub|Finnhub|data|key
finviz|Finviz|data|key
firebase|Firebase|code|key
fireberry|Fireberry|crm|key
firecrawl|Firecrawl|data|key
fireflies|Fireflies|ai|key
fireworks_ai|Fireworks AI|ai|key
firmable|Firmable|data|key
firmao|Firmao|crm|key
firstemployee_mcp|First Employee|projects|self
firstmonday_mcp|First Monday|people|self
fish_audio|Fish Audio|ai|key
fittins_ai_mcp|Fittins AI|design|self
mcp_fiuto_ai_mcp|Fiuto|data|self
fivebar_mcp|Fivebar|data|self
fixer|Fixer|code|key
fixer_io|Fixer.io|code|key
flatfile|Flatfile|code|key
flavo_mcp|Flavo|design|self
fleetio|Fleetio|projects|key
flett_mcp|Flett|files|self
flexisign|Flexisign|files|key
flightseatmap_mcp|FlightSeatmap|data|self
float|Float|projects|key
flora_mcp|FLORA|design|self
flotiq|Flotiq|files|key
flourish_mcp|Flourish|design|self
flowaccount_mcp|FlowAccount|crm|self
flowiseai|Flowiseai|ai|key
flowleap_patent_ai_mcp|FlowLeap Patent AI|data|self
flowlines_mcp|Flowlines|data|self
flowstep_mcp|Flowstep|files|self
flutterwave|Flutterwave|sell|key
fluxguard|Fluxguard|code|key
fly|Fly|code|key
foliora_mcp|Foliora|marketing|self
folk|Folk|crm|key
follow_up_boss|Follow Up Boss|crm|key
fomo|Fomo|marketing|key
foodphoto_mcp|FoodPhoto|marketing|self
footballgpt_mcp|FootballGPT|other|self
forcemanager|Forcemanager|crm|key
formbricks|Formbricks|forms|key
formcarry|Formcarry|forms|key
formcrafts|Formcrafts|forms|key
formdesk|Formdesk|forms|key
formilla|Formilla|support|key
forminal_mcp|Forminal|forms|self
formsite|Formsite|forms|key
formslist_mcp|FormsList|forms|self
fotor_mcp|Fotor|projects|self
foursquare|Foursquare|data|key
frame_io_v4|Frame.io V4|design|ours
frameo_mcp|Frameo|projects|self
framer|Framer|design|key
fraudlabs_pro|FraudLabs Pro|code|key
fred|FRED|data|key
free_mcp|Free.ai|design|self
freee|freee|books|ours
freightby_mcp|FreightBy|other|self
freshdesk|Freshdesk|crm|key
freshsales|Freshsales|crm|key
freshservice|Freshservice|support|key
frigade|Frigade|other|key
front|Front|support|key
fullenrich|FullEnrich|crm|key
fullpath|Fullpath|crm|key
fullstory|FullStory|data|key
tryfundable|Fundable|crm|key
fundup_mcp|Fundup AI|crm|self
fuseai|FuseAI|ai|key
fusedesk|FuseDesk|support|key
futureagi|FutureAGI|ai|key
fynk|fynk|files|key
gagelist|Gagelist|code|ours
gainflow_mcp|Gainflow|marketing|self
gainsight_mcp|Gainsight|other|ours
gamma|Gamma|ai|key
gan_ai|Gan.AI|ai|key
garmlink_mcp|garmlink|files|self
gatherup|Gatherup|marketing|key
geekflare|Geekflare|code|key
gelato|Gelato|sell|key
gelee_mcp|Gelee|crm|self
gemfury|Gemfury|code|key
gemini|Gemini|ai|key
gemini_notebook|Gemini Notebook|ai|ours
gender_api|Gender API|code|key
genderapi_io|GenderAPI.io|code|key
genderize|Genderize|code|key
genfeed_mcp|Genfeed|marketing|self
genius|Genius|code|ours
genlook_virtual_try_on_mcp|Genlook Virtual Try-On|design|self
genter|Genter|ai|key
gentoon_mcp|GenToon|design|self
geoapify|Geoapify|data|key
geocodio|Geocodio|code|key
geokeo|Geokeo|code|key
geolith_mcp|geolith|data|self
getanyapi|GetAnyAPI|code|key
getdot|GetDot|data|key
getform|Getform|forms|key
getleads|GetLeads|ai|key
getprospect|Getprospect|marketing|key
getresponse|GetResponse|marketing|key
getsearchablepdf_mcp|GetSearchablePDF|files|self
getstream_mcp|GetStream|chat|self
get_transcribe|GetTranscribe|ai|key
gift_up|Gift Up!|sell|key
gigasheet|Gigasheet|files|key
giphy|Giphy|design|key
gist|Gist|code|key
gitbook_mcp|GitBook|code|self
gitea|Gitea|code|key
givebutter|Givebutter|sell|key
gladia|Gladia|ai|key
glasp|Glasp|files|key
glasser_mcp|Glasser|other|self
gleap|Gleap|support|key
glen_mcp|Glen|projects|self
glide_mcp|Glide|code|self
glif_mcp|Glif|projects|self
globalping|Globalping|code|key
gmail_postmaster_tools|Gmail Postmaster Tools|marketing|ours
go_upc|Go-UPC|sell|key
gocardless|GoCardless|sell|bearer
godial|Godial|crm|key
gofile|GoFile|files|key
goodapi_plant_trees|GoodAPI: Plant Trees|sell|key
goodbits|Goodbits|marketing|key
goodsender_mcp|GoodSender|marketing|self
goody|Goody|sell|key
google_address_validation|Google Address Validation|code|key
google_admin|Google Admin|code|ours
google_apps_script|Google Apps Script|code|ours
google_chat|Google Chat|projects|ours
google_chrome_enterprise|Google Chrome Enterprise|code|ours
google_cloud_console|Google Cloud Console|code|key
google_cloud_identity|Google Cloud Identity|code|ours
google_cloud_logging|Google Cloud Logging|code|ours
google_cloud_pubsub|Google Cloud Pub/Sub|code|ours
google_cloud_sql|Google Cloud SQL Admin|data|ours
google_cloud_storage|Google Cloud Storage|files|ours
google_cloud_vision|Google Cloud Vision|ai|key
google_compute_engine|Google Compute Engine|code|ours
google_data_studio|Google Data Studio|data|ours
google_drive_activity|Google Drive Activity|files|ours
googleforms|Google Forms|projects|ours
google_groups_settings|Google Groups Settings|projects|ours
google_health|Google Health|files|ours
googlekeep|Google Keep|files|ours
google_kubernetes_engine|Google Kubernetes Engine|code|ours
google_maps|Google Maps|data|click
google_merchant|Google Merchant Center|sell|ours
googlephotos|Google Photos|design|click
google_site_verification|Google Site Verification|design|ours
google_stitch|Google Stitch|projects|key
googlesuper|Google Super|files|click
google_tag_manager|Google Tag Manager|marketing|ours
google_alert_center|Google Workspace Alert Center|code|ours
google_license_manager|Google Workspace License Manager|code|ours
googlecontacts|Googlecontacts|projects|ours
gorilladesk|GorillaDesk|crm|key
gosquared|Gosquared|data|key
go_table|GoTable|calendar|key
goto_connect|GoTo Connect|chat|ours
go_to_training|GoTo Training|forms|ours
gptbots|GPTBots|ai|key
gradium|Gradium|ai|key
grafana|Grafana|code|bearer
grafana_cloud_mcp|Grafana Cloud|data|self
grafbase|Grafbase|code|key
grain|Grain|ai|key
granola_mcp|Granola|projects|self
graphhopper|GraphHopper|data|key
greptile_mcp|Greptile|files|self
greynoise|GreyNoise|code|key
ttrpg_mcp|Grimoire|marketing|self
griptape|Griptape|ai|key
grist|Grist|projects|key
grok|Grok|ai|key
groqcloud|GroqCloud|ai|key
growthbook_mcp|GrowthBook|code|self
gtmetrix|GTmetrix|code|key
guidemark_mcp|GuideMark|other|self
gusto|Gusto|people|ours
habitica|Habitica|projects|key
hackerrank_work|HackerRank Work|code|key
hackmd|HackMD|files|key
halopsa|HaloPSA|support|ours
gethandler_mcp|Handler|marketing|self
handwrite|Handwrite.io|sell|key
handwrytten|Handwrytten|marketing|key
happy_scribe|Happy Scribe|ai|key
harmonic|Harmonic|crm|key
harness|Harness|code|key
harnessrouter|HarnessRouter|ai|key
harvestapi|HarvestAPI|people|key
harvey|Harvey|ai|key
hashnode|Hashnode|code|key
headout|Headout|calendar|key
heartbeat|Heartbeat|projects|key
heights_platform|Heights Platform|forms|key
helixdb|HelixDB|data|key
helloleads|Helloleads|crm|key
hello_tracks|HelloTracks|projects|key
helpdesk|Helpdesk|support|key
help_spot|HelpSpot|support|key
helpwise|Helpwise|support|key
here|HERE|data|key
hevy|Hevy|forms|key
hex|Hex|data|key
hexclave|Hexclave|code|key
heyadpilot_mcp|HeyAdpilot|data|self
heygen|HeyGen|ai|key
heyreach|Heyreach|marketing|key
heyy|Heyy|chat|key
heyzine|Heyzine|files|key
hibob|HiBob|people|key
hidemy_mcp|HideMy|ai|self
higgsfield|Higgsfield|ai|key
highergov|Highergov|data|key
highlevel_agency|HighLevel Agency|crm|ours
hireflix|Hireflix|people|key
hiremike_mcp|HireMike|people|self
hitpay|HitPay|sell|key
hive|Hive|projects|key
hjarni|Hjarni|files|key
hlr_lookup|HLR Lookup|chat|key
hmrc_vat|HMRC VAT (Making Tax Digital)|books|ours
holded|Holded|crm|key
honcho|Honcho|ai|key
honeybadger|Honeybadger|code|key
honeycomb_mcp|Honeycomb|code|self
honeyhive|Honeyhive|ai|key
hookdeck|Hookdeck|code|key
hostinger|Hostinger|code|key
hotspotsystem|Hotspotsystem|code|key
housecall_pro|Housecall Pro|crm|key
hr_partner|HR Partner|people|key
hrva_cc_mcp|hrva.cc|other|self
html_to_image|HTML to Image|design|key
htmlcss_to_image|HTML/CSS to Image|design|key
hub_planner|Hub Planner|projects|key
hugging_face|Hugging Face|ai|click
hitl|Human Approval - HITL Platform|ai|key
humanitix|Humanitix|forms|key
humanloop|Humanloop|ai|key
hunter|Hunter|crm|key
hydradb|HydraDB|data|key
hypaware_mcp|HypAware|ai|self
hypeauditor|Hypeauditor|marketing|key
hyperbrowser|Hyperbrowser|data|key
hyperise|Hyperise|marketing|key
hypotize|Hypotize|projects|key
ibm_x_force_exchange|IBM X-Force Exchange|code|key
iconik|iconik|files|key
icons8|Icons8|design|key
icypeas|Icypeas|crm|key
idealpostcodes|Ideal Postcodes|code|key
identitycheck|Identitycheck|code|key
ideogram_mcp|Ideogram|design|self
idiolect_ai_mcp|Idiolect AI|files|self
idrive_mcp|IDrive|files|self
ignav_flights|Ignav Flights|calendar|key
ignisign|Ignisign|files|key
ilert|iLert|code|key
i_love_pdf|iLovePDF|files|key
imagekit_io|ImageKit|design|key
imagerouter|ImageRouter|ai|key
imagior|Imagior|design|key
imejis_io|Imejis.io|design|key
imgbb|ImgBB|design|key
imgix|Imgix|design|key
imply_polaris|Imply Polaris|data|key
inblog|Inblog|ai|key
incident_io|incident.io|code|key
inductive_bio_mcp|Inductive Bio|ai|self
influxdb_cloud|InfluxDB Cloud|data|key
inistate|Inistate|design|key
initialed_ai__quotes_and_contracts_for_small_business_mcp|Initialed AI: Quotes and Contracts for Small Business|files|self
insighto_ai|Insighto.ai|ai|key
instantly|Instantly|marketing|key
instatus|Instatus|code|key
intelliprint|Intelliprint|files|key
intelliswarm_agent_marketplace_mcp|IntelliSwarm agent marketplace|data|self
interzoid|Interzoid|data|key
invalid_bounce|Invalid Bounce|marketing|key
invofox|Invofox|files|key
invopop|Invopop|books|key
inworld_ai|Inworld AI|ai|key
ip2location|Ip2Location|code|key
ip2location_io|IP2Location.io|data|key
ip2proxy|Ip2Proxy|code|key
ip2whois|Ip2Whois|code|key
ipdata_co|Ipdata.co|code|key
ipgeolocation|IPGeolocation.io|code|key
ipinfo_io|IPinfo|code|key
iplocate|IPLocate|data|key
ip_registry|IPRegistry|data|key
iqair_airvisual|IQAir AirVisual|code|key
ironclad|Ironclad|files|ours
iterable|Iterable|marketing|key
iterant_mcp|Iterant|marketing|self
iterate|Iterate|forms|key
itm_platform|ITM Platform|projects|key
jade_note_mcp|Jade Note|projects|self
jam|Jam|code|key
janney_ai_creator_search_mcp|Janney AI Creator Search|marketing|self
jentic_mcp|Jentic|data|self
jev|Jev|ai|key
jibble|Jibble|people|ours
jigsawstack|Jigsawstack|ai|key
jinko|Jinko|calendar|key
jira_service_management|Jira Service Management|files|ours
job_search|Job Search|people|key
jobber|Jobber|crm|ours
jobnimbus|JobNimbus|crm|key
jogg_ai|JoggAI|ai|key
jotform|Jotform|forms|key
jotform_sign|Jotform Sign|files|key
judge_me|Judge.me|marketing|ours
juicebox_mcp|Juicebox|people|self
jumpcloud|JumpCloud|code|key
junglescout|Jungle Scout|sell|key
just_one_api|Just One API|marketing|key
kadmo_mcp|Kadmo|ai|self
kadoa|Kadoa|ai|key
kaggle|Kaggle|ai|key
kahoot_mcp|Kahoot|projects|self
kajabi|Kajabi|forms|ours
kaleido|Kaleido|code|key
kanban_tool|Kanban Tool|projects|key
kanbanize|Kanbanize|projects|key
kapso|Kapso|chat|key
kapwing_mcp|Kapwing|projects|self
keen_io|Keen.io|data|key
keenable|Keenable|ai|key
keiki_mcp|Keiki|ai|self
kernel|Kernel|code|key
keyword|Keyword|marketing|key
keyzy|Keyzy|code|key
kibana|Kibana|data|key
kickbox|Kickbox|marketing|key
kieai|Kieai|ai|key
kinsy_mcp|Kinsy|ai|self
kintone|Kintone|people|key
kintone_rest|Kintone REST|design|ours
kipper_mcp|Kipper|books|self
kitt|Kitt AI|marketing|key
klarna|Klarna|sell|key
klaviyo|Klaviyo|marketing|key
klazify|Klazify|code|key
klipa_mcp|Klipa|design|self
klipfolio|Klipfolio|data|key
klype_ai_mcp|Klype AI|marketing|self
knack|Knack|data|key
knock_mcp|Knock|files|self
knowra_mcp|Knowra|data|self
koboshi_mcp|Koboshi|other|self
kobotoolbox|KoboToolbox|forms|key
kommo|Kommo|crm|ours
kommunicate|Kommunicate|chat|key
konghq_mcp|Kong Konnect|data|self
kontent_ai|Kontent.ai|files|key
kore_ai|Kore.ai XO|ai|key
korzy_mcp|Korzy|code|self
kraken_io|Kraken.io|design|key
krea_mcp|Krea|marketing|self
kroger|Kroger|sell|ours
ktemia_mcp|Ktemia|calendar|self
kuickr_mcp|Kuickr|forms|self
kuliko_mcp|Kuliko AI|files|self
kyvvu|Kyvvu|ai|key
l2s|L2s|marketing|key
lagrowthmachine|La Growth Machine|marketing|key
labs64_netlicensing|Labs64 NetLicensing|code|key
labsmobile|LabsMobile|chat|basic
lakera_guard|Lakera Guard|ai|key
lambdatest|Lambdatest|code|key
landbot|Landbot|ai|key
langbase|Langbase|ai|key
langfuse|Langfuse|code|key
langsmith_mcp|LangSmith|projects|self
laposta|Laposta|marketing|key
lark|Lark|projects|ours
launch_darkly|LaunchDarkly|code|key
lawmatics|Lawmatics|crm|ours
lawve_mcp|Lawve|data|self
layerre|Layerre|design|key
lc_cx|lc.cx|marketing|key
leadboxer|LeadBoxer|data|key
leadfeeder|Leadfeeder|data|key
leadiq|LeadIQ|crm|key
leadmagic|LeadMagic|crm|key
leadoku|Leadoku|crm|key
leadreef_mcp|LeadReef|crm|self
leadsforge|Leadsforge|ai|key
ledg_mcp|Ledg|books|self
leexi|Leexi|ai|key
legal_data_hunter_mcp|Legal Data Hunter|ai|self
leiga|Leiga|projects|key
lejr_mcp|Lejr|books|self
lemlist|Lemlist|marketing|key
lemon_squeezy|Lemon Squeezy|sell|key
lessonspace|Lessonspace|forms|key
letterly_mcp|Letterly|projects|self
lettr|Lettr|marketing|key
levea_mcp|Levea|marketing|self
lever|Lever|people|key
leverly|Leverly|crm|key
lexoffice|Lexoffice|books|key
lightspeed|Lightspeed Retail X-Series|sell|ours
lilt_mcp|LILT|ai|self
limadata|LimaData|ai|key
line|LINE|chat|key
linguapop|Linguapop|forms|key
linguin_ai|Linguin AI|ai|key
linkhut|Linkhut|files|click
linkly|Linkly|marketing|key
link_twin|LinkTwin|marketing|key
linkup|Linkup|data|key
linode|Linode|code|key
linq|Linq|chat|key
listclean|Listclean|marketing|key
listennotes|Listen Notes|design|key
litescribe_mcp|LiteScribe|meetings|self
livechat|LiveChat|support|ours
livesession|LiveSession|data|key
livestorm_mcp|Livestorm|forms|self
llamaindex_mcp|LlamaIndex|files|self
llm_api|LLM API|ai|key
llmwhisperer|LLMWhisperer|ai|key
lmnt|LMNT|ai|key
lob|Lob|marketing|key
lodgify|Lodgify|calendar|key
logfire_mcp|Logfire|data|self
logo_dev|Logo.dev|crm|key
logrocket|LogRocket|code|key
lokalise|Lokalise|projects|key
longbridge_mcp|Longbridge|data|self
loomio|Loomio|projects|key
loop_voice_mcp|Loop Voice|marketing|self
loops_so|Loops.so|marketing|key
lotsblog_mcp|LotsBlog|calendar|self
lottiefiles_mcp|LottieFiles|design|self
lovable|Lovable|design|key
loyal_stay_mcp|Loyal Stay|crm|self
loyverse|Loyverse|sell|key
lucid_mcp|Lucid|files|self
lukka|Lukka|data|key
luma_labs|Luma Labs|ai|key
lumify|Lumify|calendar|key
lunarcrush_mcp|LunarCrush|data|self
lusha|Lusha|crm|key
lusor_mcp|Lusor|ai|self
lyravox_mcp|Lyravox|design|self
lyzr|Lyzr|ai|key
made_mcp|Made|design|self
magic_hour|Magic Hour|ai|key
magic_patterns_mcp|Magic Patterns|files|self
magicslides|MagicSlides|ai|key
magnetic|Magnetic|projects|key
mailbluster|MailBluster|marketing|key
mailboxlayer|Mailboxlayer|marketing|key
mailboxvalidator|MailboxValidator|marketing|key
mail_channels|MailChannels|marketing|key
mailcheck|Mailcheck|marketing|key
mailcoach|Mailcoach|marketing|key
maildroppa|Maildroppa|marketing|key
mailercheck|Mailercheck|marketing|key
mailercloud|Mailercloud|marketing|key
mailerlite|MailerLite|marketing|key
mailersend|MailerSend|marketing|key
mailfloss|mailfloss|marketing|key
mails_so|Mails.so|marketing|key
mailslurp|MailSlurp|marketing|key
mailsoftly|Mailsoftly|marketing|key
mailtrap|Mailtrap|code|bearer
mail_up|MailUp|marketing|ours
mailvalid|MailValid|marketing|key
mailveri|MailVeri|marketing|key
maintainx|Maintainx|projects|key
make|Make|marketing|key
manageengine_servicedesk_plus|ManageEngine ServiceDesk Plus Cloud|support|ours
manto_mcp|Manto|projects|self
manus|Manus|projects|key
many_chat|Manychat|marketing|key
manyreach|ManyReach|marketing|key
mapbox|Mapbox|data|key
mapexporter_google_maps_mcp|MapExporter Google Maps|data|self
mapflow|Mapflow.ai|ai|key
mapulus|Mapulus|code|key
marcopolo_mcp|MarcoPolo|data|self
marketstack|Marketstack|data|key
markup_ai|Markup AI|ai|key
mymarky_mcp|Marky|marketing|self
massive_mcp|Massive|sell|self
mastercard_open_finance|Mastercard Open Finance US|sell|key
mastra|Mastra|code|key
mathpix|Mathpix|files|key
matterport|Matterport|code|basic
maven|Maven|sell|key
maximem_mcp|Maximem Synap|ai|key
maxio|Maxio|sell|key
mazdek_ai_mcp|mazdek AI - Kurdish Language Tools|ai|self
meetgeek|MeetGeek|projects|key
meister_task|MeisterTask|projects|ours
melo|Melo|data|key
mem|Mem|files|key
mem0|Mem0|ai|key
memberspot|Memberspot|forms|key
memberstack|Memberstack|code|key
membervault|Membervault|forms|key
memelord|Memelord|ai|key
memocore_mcp|Memocore|projects|self
merchantpro|MerchantPro|sell|key
mercury_mcp|Mercury|other|self
meshy|Meshy|ai|key
metabase|Metabase|data|key
metaphor|Metaphor|data|key
metatextai|Metatextai|ai|key
metricool_mcp|Metricool|marketing|self
metronome|Metronome|books|bearer
mezmo|Mezmo|code|key
microsoft_365|Microsoft 365|marketing|click
microsoft_copilot|Microsoft 365 Copilot|ai|ours
microsoft_advertising|Microsoft Advertising|ads|ours
microsoft_clarity|Microsoft Clarity|data|key
microsoft_dataverse|Microsoft Dataverse|data|ours
microsoft_defender|Microsoft Defender|code|ours
microsoft_dynamics_365_business_central|Microsoft Dynamics 365 Business Central|books|ours
microsoft_entra_id|Microsoft Entra ID|code|ours
microsoft_fabric|Microsoft Fabric|data|click
microsoft_intune|Microsoft Intune|code|ours
microsoft_purview|Microsoft Purview|code|ours
microsoft_sentinel|Microsoft Sentinel|code|ours
microsoft_viva_engage|Microsoft Viva Engage|projects|ours
midpage_mcp|Midpage|data|self
mighty_networks|Mighty Networks|projects|key
mihu_ai|Mihu AI|ai|key
millionphones|MillionPhones|crm|key
mindbody|Mindbody|calendar|key
minelead|Minelead.io|ai|key
minerstat|Minerstat|code|key
minimax|MiniMax|ai|key
mintlify|Mintlify|code|key
mireye|Mireye|data|key
miromiro_mcp|MiroMiro|marketing|self
miru|Miru|code|key
missive|Missive|marketing|key
mistral_ai|Mistral AI|ai|key
mixcloud|Mixcloud|design|ours
mixmax|Mixmax|marketing|key
mixpanel|Mixpanel|data|basic
mobbin|Mobbin|design|key
mobile_next_mcp|Mobile Next|code|self
mobile_text_alerts_mcp|Mobile Text Alerts|calendar|self
mocean|Mocean|chat|key
moco|Moco|projects|key
modelry|Modelry|sell|key
modem|Modem|data|key
moderationapi|Moderation API|ai|key
mollie|Mollie|sell|key
moltsets|MoltSets|crm|key
money_forward|Money Forward|books|ours
moneyheap_mcp|Moneyheap|calendar|self
mongodb|MongoDB|data|ours
getmontage_mcp|Montage|projects|self
moonclerk|Moonclerk|sell|key
moonlit_mcp|Moonlit|files|self
moosend|Moosend|marketing|key
mopinion|Mopinion|data|key
more_trees|More Trees|forms|key
morgen_mcp|Morgen|calendar|self
motherduck_mcp|MotherDuck|calendar|self
motiblog_mcp|MotiBlog|data|self
motion|Motion|projects|key
mosaic_motion_mcp|Motion by Mosaic|marketing|self
motionflare_mcp|Motionflare|marketing|self
motive|Motive|code|ours
moz|Moz|marketing|key
mrscraper|MrScraper|data|key
msg91|Msg91|chat|key
muapi|MuAPI|ai|key
museray_ai_mcp|MuseRay AI|projects|self
mux_mcp|Mux|design|self
mx_technologies|MX Technologies|code|basic
mx_toolbox|MXToolbox|code|key
my_next_adventure_mcp|My Next Adventure|forms|self
myemailverifier|MyEmailVerifier|marketing|key
myoamigo_mcp|MyoAmigo|other|self
namsor|NamSor|ai|key
nango|Nango|code|key
nano_nets|Nanonets|ai|key
nanonets_ocr|Nanonets OCR|files|key
narwhal_api|Narwhal API|data|key
nasa|Nasa|code|key
nasdaq|Nasdaq|data|key
naumu_mcp|Naumu|projects|self
navan|Navan|books|ours
needle|Needle|ai|key
neetoform|NeetoForm|forms|key
neo4j|Neo4J|code|key
neon|Neon|data|key
nethunt_crm|NetHunt CRM|crm|basic
netlicensing|NetLicensing|code|key
netlify_mcp|Netlify|code|self
netsuite|NetSuite|books|ours
neume_mcp|Neume|design|self
neuronwriter|Neuronwriter|marketing|key
neutrino|Neutrino|code|key
neverbounce|NeverBounce|marketing|key
new_relic|New Relic|code|key
news_api|NewsAPI|data|key
newscatcher_mcp|NewsCatcher|calendar|self
nexrex_mcp|NexRex|other|self
nextdns|Nextdns|code|key
nextiva|Nextiva|chat|key
mytime|Nextiva: MyTime Partners API|calendar|key
nextlang_mcp|NextLang|other|self
ngram|Ngram|ai|key
ngrok|Ngrok|code|key
cognigy|NiCE Cognigy|ai|key
nice_cxone|NICE CXone|support|ours
niftyimages|Niftyimages|marketing|key
nightbot|Nightbot|other|ours
ninox|Ninox|data|key
nmbrs|Nmbrs|people|ours
nmkr_studio|NMKR Studio|sell|key
nocodb|NocoDB|data|key
nocrm_io|NoCRM.io|crm|key
noloco|Noloco|design|key
northflank|Northflank|code|key
notebook_lm|NotebookLM|ai|click
notra|Notra|ai|key
novu_mcp|Novu|ai|self
nozbe_teams|Nozbe Teams|projects|key
npm|Npm|code|key
ntfy|ntfy|chat|key
nusii_proposals|Nusii proposals|books|key
nutrient_document_web_services_api|Nutrient Document Web Services API|code|key
nutshell|Nutshell|crm|basic
nylas_mcp|Nylas|calendar|key
obm_mcp|OBM - Open Brazil Market|forms|self
oboard|Oboard|projects|key
ocean_io|Ocean.io|crm|key
ocr_web_service|OCR Web Service|ai|basic
ocrspace|OCR.space|files|key
octagon_mcp|Octagon|meetings|self
octen|Octen|ai|key
odata|OData|data|basic
odoo|Odoo|crm|key
ohdear_mcp|Oh Dear|design|self
oksign|Oksign|files|key
okzest|OKZest|design|key
ollama|Ollama|ai|key
olostep|Olostep|data|key
omilia|Omilia|ai|key
omnara|Omnara|ai|key
onedesk|Onedesk|support|key
onepage|Onepage|projects|bearer
onepin_mcp|Onepin|other|self
onesignal_rest_api|OneSignal REST API|chat|key
onesignal_user_auth|OneSignal User Auth|chat|key
onesimpleapi|OneSimpleAPI|code|key
onetapcheckin|OneTapCheckIn|forms|key
oneup|OneUp|marketing|key
onlyoffice_docspace|ONLYOFFICE DocSpace|files|key
onlysocial|OnlySocial|marketing|key
open_exchange_rates|Open Exchange Rates|data|key
openai|OpenAI|ai|key
openalex|OpenAlex|data|key
openbnb_mcp|OpenBnB|data|self
opencage|Opencage|code|key
opendocs_cc_mcp|OpenDocs.cc|marketing|self
open_fda|openFDA|data|key
openfunnel_agent_primitives|OpenFunnel Agent Primitives|ai|key
opengraph_io|OpenGraph.io|ai|key
openlayer|Openlayer|ai|key
openperplex|Openperplex|data|key
open_register|OpenRegister|data|key
openrouter|OpenRouter|ai|key
open_sea|OpenSea|sell|key
openseo_mcp|OpenSEO|marketing|self
open_subtitles|OpenSubtitles|data|key
open_table|OpenTable|calendar|ours
documentum|OpenText Documentum REST Services|files|ours
openui|OpenUI Cloud|ai|key
openweather_api|OpenWeather API|data|key
openweb_ninja|OpenWeb Ninja|ai|key
opik_mcp|Opik|data|self
opik|Opik by Comet|code|key
opn_form|Opnform|forms|key
opper_mcp|Opper|projects|self
optimoroute|OptimoRoute|projects|key
oracle_health|Oracle Health Millennium FHIR R4|code|ours
orcid|ORCID|forms|ours
order_desk|Order Desk|sell|key
ordinal|Ordinal|marketing|key
orgo|Orgo|ai|key
orgx|OrgX|ai|key
orisu_mcp|Orisu|marketing|self
orshot|Orshot|ai|key
otter_ai_mcp|Otter.ai|meetings|self
otterly_mcp|Otterly|marketing|self
outbound_dev|Outbound|ai|key
outline|Outline|projects|key
owl_protocol|Owl Protocol|code|key
ownerrez|OwnerRez|calendar|ours
padlet_mcp|Padlet|projects|self
page_x|Page X|crm|key
page_vitals|PageVitals|data|key
pandadoc|PandaDoc|files|key
papely_mcp|Papely|files|self
paperform|Paperform|forms|key
paragraph_mcp|Paragraph|marketing|self
parallel|Parallel|data|key
parallel_task_mcp|Parallel Task|projects|self
parceled_mcp|Parceled|data|self
park_graph_mcp|Park Graph|forms|self
parma|Parma|crm|key
parrotnotes_mcp|ParrotNotes|meetings|self
parse_bot|Parse.bot|ai|key
parsehub|Parsehub|ai|key
parsera|Parsera|ai|key
parseur|Parseur|ai|key
parsio|Parsio|ai|key
parsio_io|Parsio.io|ai|key
particl_mcp|Particl|crm|self
passcreator|Passcreator|forms|key
passslot|Passslot|forms|key
past_dev|Past.dev|ai|key
patentassist_mcp|PatentAssist|data|self
pathhub_ai_mcp|PathHub AI|projects|self
patreon|Patreon|sell|ours
paved|Paved|marketing|key
paychasers|PayChasers|sell|key
payhere|Payhere|sell|key
payhip|Payhip|sell|key
paylocity|Paylocity|people|ours
paylocity_weblink|Paylocity WebLink|people|ours
paypal|Paypal|sell|ours
zettle|PayPal Zettle|sell|ours
paystack|Paystack|sell|key
pdf_blocks|PDF Blocks|files|key
pdf_munk|PDF Munk|files|key
pdf_vector|PDF Vector|ai|key
pdf_api_io|PDF-API.io|files|key
pdf_co|PDF.co|files|key
pdf4me|PDF4me|files|key
pdfgen|PDFgen|files|key
pdfless|Pdfless|files|key
pdfmonkey|PDFMonkey|files|key
peaka|Peaka|data|key
peec_ai_mcp|Peec AI|projects|self
peerdom|Peerdom|projects|key
penpot|Penpot|design|key
peopledatalabs|People Data Labs|crm|key
perigon|Perigon|data|key
perplexityai|Perplexity AI|ai|key
persistiq|Persistiq|crm|key
persona|Persona|code|key
personio|Personio|people|ours
getperspective_mcp|Perspective AI|design|self
pexels|Pexels|design|key
phantombuster|PhantomBuster|data|key
phone_harness|Phone Harness|code|key
photon_mcp|Photon|chat|self
photoroom|Photoroom|design|key
phrase|Phrase|code|key
picnie|Picnie|design|key
picsart_mcp|Picsart|design|self
piggy|Piggy|marketing|key
pigment|Pigment|data|key
piloterr|Piloterr|ai|key
pilvio|Pilvio|code|key
pinata|Pinata|files|key
pinecone|Pinecone|ai|key
pingbell|Pingbell|chat|key
pingdom|Pingdom|code|key
pingone|PingOne|code|ours
pinterest|Pinterest|books|click
pipeless|Pipeless Recommendations|ai|key
pipeline_crm|Pipeline CRM|crm|key
pitchbook|PitchBook|data|key
pivot|Pivot|projects|key
pixeldojo_mcp|Pixel Dojo|design|self
pixel_engine_mcp|Pixel Engine|design|self
pixelbin_mcp|Pixelbin|design|self
pixverse|PixVerse|ai|key
placekey|Placekey|data|key
placid|Placid|design|key
plaid|Plaid|sell|key
plain|Plain|support|key
planetscale|PlanetScale|data|ours
planly|Planly|marketing|key
planyo_online_booking|Planyo Online Booking|calendar|key
plasmic|Plasmic|design|key
platerecognizer|Plate Recognizer|ai|key
plausible_analytics|Plausible Analytics|data|key
plisio|Plisio|sell|key
plivo|Plivo|chat|key
ploid|Ploid|ai|key
plurality_mcp|Plurality|data|self
pneumatic|Pneumatic|projects|key
pocketsmith|PocketSmith|books|key
podio|Podio|projects|ours
podstow_mcp|Podstow|ai|self
pointagram|Pointagram|projects|key
polar|Polar|sell|key
polar_signals_mcp|Polar Signals|projects|key
polyai|PolyAI|ai|key
polygon|Polygon|data|key
polygon_io|Polygon.io|data|key
polymarket|Polymarket US|sell|key
polymer_co|Polymer.co|people|key
poma_grill|POMA Grill|ai|key
poof|Poof|sell|key
popupsmart|Popupsmart|marketing|key
portant_mcp|Portant|files|self
porter_mcp|Porter|projects|self
postal_data_api|Postal Data API|code|key
postalytics|Postalytics|marketing|key
postey_mcp|Postey|marketing|self
postgrid|Postgrid|code|key
postgrid_verify|PostGrid Verify|code|key
posthog|PostHog|data|key
postiz_mcp|Postiz|marketing|key
postman|Postman|code|key
postmark|Postmark|marketing|key
postpone|Postpone|marketing|key
postwire|PostWire|marketing|key
predicthq|PredictHQ|data|key
predict_leads|PredictLeads|crm|key
prerender|Prerender|marketing|key
presenton|Presenton|ai|key
preuve_ai_market_research_mcp|Preuve AI Market Research|projects|self
pricemend|Pricemend|sell|key
printautopilot|Printautopilot|code|key
printful|Printful|sell|key
printify|Printify|sell|key
prisma|Prisma|data|click
prismareviews_mcp|Prisma Reviews|forms|self
prismic|Prismic|design|key
proabono|Proabono|sell|basic
process_street|Process Street|projects|key
procfu|Procfu|code|key
procore_company_admin|Procore Company Admin|projects|ours
procore_core|Procore Core|projects|ours
procore_field_operations|Procore Field Operations|projects|ours
procore_financials|Procore Financials|books|ours
procore_preconstruction|Procore Preconstruction|projects|ours
procore_project_documents|Procore Project Documents|projects|ours
procore_quality_safety|Procore Quality & Safety|projects|ours
procore_resource_management|Procore Resource Management|projects|ours
product_hunt|Product Hunt|projects|bearer
productlane|Productlane|support|key
productnow_mcp|ProductNow|files|self
project_bubble|Project Bubble|projects|key
prometheor_mcp|Prometheor|projects|self
prompt_hub|PromptHub|ai|key
promptlayer|PromptLayer|ai|key
promptmate_io|Promptmate.io|ai|key
proofly|Proofly|marketing|key
prosodyai_mcp|ProsodyAI|design|self
prospeo|Prospeo|crm|key
proxiedmail|Proxiedmail|marketing|key
pumble|Pumble|chat|key
purechecker|PureChecker|marketing|key
push_by_techulus|Push by Techulus|chat|key
push_alert|PushAlert|chat|key
pushbullet|Pushbullet|chat|click
pushinator|Pushinator|chat|key
pushover|Pushover|chat|key
pylon_mcp|Pylon|support|self
qr_manager_mcp|QR Manager|data|self
qrx_mcp|QRX|design|self
quaderno|Quaderno|books|key
quickenrich|QuickEnrich|ai|key
quicknode_mcp|QuickNode|other|self
quiltt|Quiltt|code|key
quintadb|QuintaDB|data|key
quire_mcp|Quire|sell|self
quiverai|QuiverAI|ai|key
quo|Quo|chat|key
qwilr|Qwilr|books|key
radar|Radar|data|key
rafflys|Rafflys|marketing|key
ragic|Ragic|data|key
ragie|Ragie|code|key
railway|Railway|code|key
raindrop|Raindrop.io|files|key
raisely|Raisely|sell|key
rake_mcp|Rake|other|self
rallyprop__sbir__ota_mcp|RallyProp: SBIR, OTA & Federal Innovation Funding|data|self
ramp_mcp|Ramp|other|self
rankcycle_mcp|RankCycle|marketing|self
rawg_video_games_database|RAWG Video Games Database|forms|key
razorpay|Razorpay|sell|key
rd_station_marketing|RD Station Marketing|marketing|ours
re_amaze|Re:amaze|support|key
reachlee_mcp|Reachlee|crm|self
read_ai_mcp|Read AI|meetings|self
readwise_reader|Readwise Reader|files|key
realphonevalidation|Realphonevalidation|chat|key
rebrandly_mcp|Rebrandly|marketing|self
recallai|Recall.ai|ai|key
recraft|Recraft|ai|key
recruitee|Recruitee|people|key
recurly|Recurly|sell|key
redcircle_api|RedCircle API|code|key
redirect_pizza|redirect.pizza|marketing|key
referralrock|ReferralRock|marketing|basic
refiner|Refiner|forms|key
relay_mcp|Relay|files|self
reloadly|Reloadly|sell|ours
remarkety|Remarkety|marketing|key
remote|Remote|people|key
remote_retrieval|Remote Retrieval|code|key
render|Render|code|key
renderform|Renderform|design|key
renderly_mcp|Renderly|projects|self
rentman|Rentman|projects|key
repairshopr|RepairShopr|crm|key
replay_mcp|Replay|files|key
replicate|Replicate|ai|key
replient_ai_mcp|replient.ai|marketing|self
replo|Replo|design|key
reply|Reply|marketing|key
reply_io|Reply.io|marketing|key
request_tracker|Request Tracker (RT)|support|key
resource_planner|Resource Planner|projects|key
respond_io|Respond.io|support|key
restream|Restream|design|ours
retable|Retable|files|key
retailed|Retailed|sell|key
retellai|Retell AI|ai|key
reteno|Reteno|marketing|key
retently|Retently|forms|key
rev|Rev AI|ai|key
revelara_mcp|Revelara|files|self
revid_mcp|Revid|forms|self
revolt|Revolt|chat|key
revscope_mcp|RevScope|data|self
right_suite_mcp|Right Suite|forms|self
rillet|Rillet|books|self
ring_central|RingCentral|chat|ours
ritekit|Ritekit|marketing|key
rivul_mcp|Rivul|ai|self
rize|Rize|projects|key
rkvst|Rkvst|code|key
roam|Roam|chat|click
roblox|Roblox|sell|key
roboflow|Roboflow|ai|key
rocketadmin|Rocketadmin|code|key
rocketlane|Rocketlane|projects|key
rocket_reach|RocketReach|crm|key
roic_ai_financial_data_mcp|ROIC.AI Financial Data|meetings|self
rolev_ai_job_search_mcp|Rolev.ai Job Search|data|self
rollbar|Rollbar|code|key
roller|ROLLER|calendar|key
rootly|Rootly|code|key
rosette_text_analytics|Rosette Text Analytics|ai|key
route4me|Route4me|projects|key
rudderstack_transformation|RudderStack Transformation|data|basic
rulebricks|Rulebricks|code|key
runpod|RunPod|code|key
runta|Runta|code|key
runway|Runway|ai|key
runwayml_mcp|Runway Dev|projects|self
safetyculture|SafetyCulture|forms|key
sagbot_mcp|SagBot|ai|self
sage_intacct|Sage Intacct|books|ours
salescadia_mcp|Salescadia|crm|self
salesflare|Salesflare|crm|key
salesforce_agentforce|Salesforce Agentforce|ai|ours
salesforce_data_360|Salesforce Data 360|data|ours
salesforce_service_cloud|Salesforce Service Cloud|crm|ours
salesmate|Salesmate|crm|key
salespeak_mcp|Salespeak|crm|self
salesrobot|SalesRobot|ai|key
sanity|Sanity|code|key
sap_ariba|SAP Ariba|sell|ours
sap_s4hana|SAP S/4HANA Cloud Public Edition|books|basic
sap_successfactors|SAP SuccessFactors|people|ours
saperly|Saperly|chat|key
saply_mcp|Saply|calendar|self
satismeter|Satismeter|forms|key
saucelabs|Saucelabs|code|basic
savethisone_mcp|Save This One|data|self
savedthat_mcp|SavedThat|meetings|self
savvycal|SavvyCal|calendar|key
scale_ai|Scale ai|ai|key
scheduleonce|Scheduleonce|calendar|key
schedulin_mcp|Schedulin|marketing|self
schooldigger|SchoolDigger|forms|key
scorecard_mcp|Scorecard|projects|self
scorestarling_mcp|ScoreStarling|files|self
scrape_do|Scrape Do|data|key
scrapecreators|ScrapeCreators|marketing|key
scrapegraph_ai|ScrapeGraphAI|data|key
scrapfly|Scrapfly|data|key
scrapingant|Scrapingant|ai|key
scrapingbee|Scrapingbee|data|key
scrapingdog|Scrapingdog|data|key
screenies_mcp|Screenies|sell|self
screenshot_api|Screenshot API|design|key
screenshot_fyi|Screenshot.fyi|code|key
screenshotbase|Screenshotbase|design|key
screenshotone|ScreenshotOne|data|key
screwtape|Screwtape|ai|key
scrubby|Scrubby|marketing|key
se_ranking|SE Ranking|marketing|key
seam|Seam|code|key
search_api|Search api|data|key
searchatlas_mcp|Search Atlas|marketing|self
search1api|Search1API|ai|key
seatable|SeaTable|data|key
sec_api|SEC API|data|key
sec|SEC EDGAR|data|key
securitytrails|Securitytrails|code|key
seek_table|SeekTable|data|key
segment|Segment|data|key
segmetrics|Segmetrics|data|key
sellfy_mcp|Sellfy|sell|self
seltz|Seltz|ai|key
semanticscholar|Semantic Scholar|data|key
semrush|Semrush|marketing|key
sendbird|Sendbird|chat|key
sendbird_ai_chabot|Sendbird AI Chatbot|ai|key
sendcove_mcp|Sendcove|calendar|self
sender|Sender|marketing|key
sendfox|SendFox|marketing|key
sendgrid|SendGrid|marketing|key
sendlane|Sendlane|marketing|key
sendloop|Sendloop|marketing|key
send_pulse|SendPulse|marketing|key
sendspark|Sendspark|design|key
sensibo|Sensibo|code|key
sentfromai|SentFromAI|marketing|key
seoptimer|SEOptimer|data|key
seqera|Seqera|code|key
sequenzy|Sequenzy|marketing|key
serpapi|SerpApi|data|key
serpdog|Serpdog|data|key
serper|Serper|data|key
serphouse|Serphouse|data|key
serply|Serply|data|key
serpstat_mcp|Serpstat|code|self
serveravatar|Serveravatar|code|key
servicenow|ServiceNow|code|basic
servicetitan|ServiceTitan|calendar|ours
sevdesk|Sevdesk|books|key
seven_io|Seven.io|chat|key
sharepoint_graph|SharePoint Graph|files|ours
shipday|Shipday|sell|key
shipeasy_mcp|Shipeasy|ai|self
shipengine|Shipengine|sell|key
shipfolio_ai_mcp|Shipfolio.ai|marketing|self
shipstation|ShipStation|sell|key
shodan|Shodan|code|key
shopify|Shopify|sell|ours
short_menu|Short Menu|marketing|key
short_io|Short.io|marketing|key
shortcut|Shortcut|projects|key
shorten_rest|Shorten.REST|marketing|key
shortpixel|Shortpixel|design|key
shotlane|Shotlane|ai|key
shotstack|Shotstack|design|key
shutterstock|Shutterstock|design|basic
sideshow|Sideshow|code|key
sidetracker|Sidetracker|data|key
signa|Signa|data|key
signal_over_noise_mcp|Signal over Noise|projects|self
signalbase|Signalbase|crm|key
signaturely|Signaturely|files|key
signeasy|Signeasy|files|ours
signl4|SIGNL4|chat|key
sign_now|SignNow|files|ours
signpath|Signpath|code|key
signwell|Signwell|files|key
signwith_mcp|SignWith|files|self
sim_mcp|Sim|projects|self
similarweb_digitalrank_api|SimilarWeb Digital Rank API|data|key
simla_com|Simla.com|crm|key
simple_analytics|Simple Analytics|data|key
simplekpi|Simplekpi|data|basic
simple_localize|SimpleLocalize|code|key
simplero|Simplero|marketing|key
simplesat|Simplesat|crm|key
simplescraper_mcp|Simplescraper|ai|self
simplio3d_mcp|Simplio3D|forms|self
simplo_mcp|Simplo|marketing|self
singularityapp_mcp|SingularityApp|projects|self
sipwire_mcp|Sipwire|chat|self
site24x7|Site24x7|code|ours
sitejar_mcp|Sitejar|marketing|self
siteleaf|Siteleaf|code|key
sitespeakai|SiteSpeakAI|ai|key
sixtyfour|Sixtyfour|ai|key
skilder_mcp|skilder|ai|self
skyfire|Skyfire|ai|key
skyvern|Skyvern|data|key
slackbot|Slackbot|chat|click
slashml_mcp|SlashML|data|self
slazzer|Slazzer|design|key
slite|Slite|files|key
smarthr|SmartHR|people|key
smartlead|SmartLead|ai|key
smartproxy|Smartproxy|data|key
smartsheet|Smartsheet|projects|bearer
smb_listings_mcp|SMB Listings|data|self
smokeball|Smokeball|projects|ours
smol_machines|Smol Machines|code|key
sms_alert|SMS Alert|chat|key
smtp2go|Smtp2go|marketing|key
smtping|SMTPing|marketing|key
smugmug|SmugMug|design|key
snapchat|Snapchat|marketing|ours
snaprender|SnapRender|ai|key
sncf|SNCF|code|key
snitcher_mcp|Snitcher|crm|self
snowflake|Snowflake|data|ours
snowflake_basic|Snowflake Basic|data|basic
snyk|Snyk|code|ours
softr|Softr|design|key
solcast|Solcast|data|key
sophos_central|Sophos Central|code|ours
soundcloud|Soundcloud|design|ours
sourcegraph|Sourcegraph|code|key
space_context_mcp|Space Context|data|self
specific|Specific|ai|key
specstream|SpecStream|ai|key
speechmatics|Speechmatics|ai|key
spider|Spider|data|key
splice_mcp|Splice|data|self
splitforms_mcp|splitforms|forms|self
splitwise|Splitwise|books|click
spoki|Spoki|marketing|key
spondyr|Spondyr|files|key
spotify|Spotify|other|ours
spotlightr|Spotlightr|design|key
spreaker|Spreaker|design|ours
spreo_mcp|Spreo|design|self
sprout_social|Sprout Social|marketing|key
spydra|Spydra|sell|key
squarespace|Squarespace|sell|key
sslmate_cert_spotter_api|SSLMate Cert Spotter API|code|key
stack_ai|Stack Ai|ai|key
stack_exchange|Stack Exchange|code|click
stackby|Stackby|files|key
stannp|Stannp|marketing|key
starcovery|Starcovery|ai|key
getstarhunt_mcp|StarHunt|people|self
starshipit|Starshipit|sell|key
starton|Starton|code|key
statable_mcp|Statable|data|self
statsig|Statsig|data|key
statuscake|Statuscake|code|key
steep_mcp|Steep|projects|self
stellar_mcp|Stellar|data|self
stemconsole_mcp|StemConsole|other|self
storeganise|Storeganise|sell|key
storerocket|Storerocket|sell|key
stormboard|Stormboard|projects|key
stormglass_io|Stormglass Io|data|key
storyblok|Storyblok|code|key
strale|Strale|code|key
strawpoll_mcp|StrawPoll|forms|self
streamtime|Streamtime|projects|key
studio_by_ai21_labs|Studio By Ai21 Labs|ai|key
stytch_mcp|Stytch|projects|self
sublime_mcp|Sublime|projects|self
submagic_mcp|Submagic|design|self
suitedash|Suitedash|projects|key
sumble|Sumble|ai|key
suno_mcp|Suno|projects|self
supabase|Supabase|code|click
supabase_read_mcp|Supabase Read|projects|self
supadata|Supadata|ai|key
superchat|Superchat|chat|key
superhuman_docs_mcp|Superhuman Docs|code|self
supermatter_mcp|Supermatter|ai|self
supermemory|Supermemory|ai|key
supernova|Supernova|design|key
supersaas|Supersaas|calendar|key
superscale_mcp|Superscale|data|self
supportbee|Supportbee|support|key
supportivekoala|Supportivekoala|design|key
surecontact|SureContact|marketing|key
surf|Surf|ai|key
surge|Surge|chat|key
surveyflip_mcp|SurveyFlip|forms|self
survey_monkey|SurveyMonkey|forms|key
survicate_mcp|Survicate|forms|self
svg_me_mcp|SVG Me|design|self
svix|Svix|code|key
swaggerhub|Swaggerhub|code|key
swarmsyncai|Swarmsyncai|code|key
switchbooks_mcp|Switchbooks|books|self
sympla|Sympla|forms|key
synapse|Synapse.org|files|bearer
synthesia|Synthesia|design|key
synthesize_bio_mcp|Synthesize Bio|code|self
synthflow_ai|Synthflow AI|ai|key
t0ggles_mcp|t0ggles|forms|self
tableau|Tableau|data|key
tactiq_mcp|Tactiq|meetings|self
taggun|Taggun|ai|key
tailscale|Tailscale|code|key
tako|Tako|ai|key
talkdesk|Talkdesk|chat|ours
tally|Tally|forms|key
tamloot_mcp|Tamloot|meetings|self
tapfiliate|Tapfiliate|marketing|key
taskaid_mcp|Taskaid|projects|self
tatum_prediction_markets|Tatum Prediction Markets|data|key
tave|Tave|crm|key
tavily|Tavily|data|key
taxjar|Taxjar|books|key
teableai_mcp|Teable|projects|self
teamcamp|Teamcamp|projects|key
teamleader|Teamleader Focus|crm|ours
teamwork|Teamwork|projects|key
telegram|Telegram|chat|key
telltale_mcp|Telltale|forms|self
telnyx|Telnyx|chat|key
teltel|Teltel|chat|key
templated|Templated|design|key
templatefox|TemplateFox|files|key
temporal|Temporal|code|key
tenderlead|TenderLead|ai|key
textcortex|Textcortex|ai|key
textit|Textit|ai|key
textrazor|TextRazor|ai|key
thanks_io|Thanks.io|marketing|key
thecompaniesapi|The Companies API|crm|key
the_drive_ai_mcp|The Drive AI|files|self
the_odds_api|The Odds API|code|key
the_org|The Org|crm|key
theirstack|TheirStack|ai|key
thinkui_mcp|ThinkUI|data|self
thoughtspot_spotter_mcp|ThoughtSpot Spotter|data|self
thrave_mcp|Thrave|files|self
threads|Threads|books|ours
thunderphone_mcp|ThunderPhone|chat|self
thunders_mcp|Thunders|ai|self
ticket_tailor_mcp|Ticket Tailor|sell|self
ticketdesk_mcp|Ticketdesk AI|support|self
ticketmaster|Ticketmaster|forms|key
tidal|TIDAL|design|ours
tidb_cloud|TiDB Cloud|data|key
tidy|Tidy|calendar|key
tidycal|TidyCal|calendar|key
tiingo|Tiingo|data|key
tik_hub|TikHub|marketing|key
tiltify|Tiltify|sell|ours
timecamp|TimeCamp|people|key
timelinesai|TimelinesAI|chat|key
timetopost|TimeToPost|marketing|key
tinyfish|TinyFish|ai|key
tinypng|TinyPNG|design|key
tinyurl|Tinyurl|marketing|key
tipalti|Tipalti|books|ours
tisane|Tisane Labs|ai|key
tldv|tl;dv|projects|key
todoforai_mcp|TODOforAI|projects|self
toggl|Toggl|people|key
toggl_track|Toggl Track|people|key
tomba|Tomba|crm|key
tomtom|Tomtom|data|key
toneden|Toneden|marketing|key
toodledo|Toodledo|projects|ours
topaz_labs|Topaz Labs|design|key
tpscheck|Tpscheck|marketing|key
trackdesk|Trackdesk|marketing|key
trackingmore|TrackingMore|sell|key
transifex_mcp|Transifex|projects|self
transloadit|Transloadit|files|key
trellus_mcp|Trellus|crm|self
trestle|Trestle|code|key
tribujus_mcp|TribuJus|data|self
trigger_dev|Trigger.dev|code|key
triggercmd|Triggercmd|code|key
trimble_connect|Trimble Connect|projects|ours
trinet|TriNet|people|ours
tripadvisor|Tripadvisor|marketing|key
tripadvisor_content_api|TripAdvisor Content API|marketing|key
triple_whale|Triple Whale|data|key
tripo3d|Tripo3D|ai|key
true_list|TrueList|marketing|key
truthscan|TruthScan|ai|key
turbot_pipes|Turbot Pipes|code|key
turso|Turso|data|key
twelve_data|Twelve Data|data|key
twenty|Twenty|crm|key
twilio|Twilio|chat|key
twistly_mcp|Twistly|ai|self
twitch|Twitch|design|click
twitter|Twitter|books|ours
twittershots|TwitterShots|design|key
twocaptcha|Twocaptcha|code|key
typecast|Typecast|ai|key
typefully|Typefully|marketing|key
typless|Typless|ai|key
u301|U301|marketing|key
uber_direct|Uber Direct|sell|ours
uipath_orchestrator|UiPath Automation Cloud (Orchestrator)|code|ours
uku|Uku|books|key
unbounce_mcp|Unbounce|ai|self
undercart_mcp|Undercart|sell|self
unifi|UniFi|code|key
unione|Unione|marketing|key
unipile|Unipile|chat|key
unirateapi|UniRateAPI|data|key
unisender|Unisender|marketing|key
uniswap_api|Uniswap Api|code|key
universe|Universe|forms|ours
unkey|Unkey|code|key
unleash|Unleash|code|key
unsplash|Unsplash|design|key
unstoppabledomains_mcp|Unstoppable Domains|sell|self
unstructured|Unstructured|ai|key
updown_io|Updown.io|code|key
uplisting|Uplisting|calendar|key
upload_to_url|Upload to URL|files|key
upload_post|Upload-Post|marketing|key
uploadcare|Uploadcare|files|key
upstash_mcp|Upstash|calendar|self
uptimerobot|UptimeRobot|code|key
urlscanio|urlscan.io|code|key
useful_work_mcp|Useful Work|design|self
userflow|Userflow|marketing|key
userjot_mcp|UserJot|other|self
userlist|Userlist|marketing|key
uthana|Uthana|ai|key
v0|V0|ai|key
valyu|Valyu|ai|key
vamotalent_mcp|Vamo Talent|files|self
vantage_mcp|Vantage|forms|self
vapi|Vapi|ai|key
vaquill|Vaquill|data|key
vast_ai|Vast.ai|ai|key
vectorshift|Vectorshift|code|key
veed_mcp|VEED|design|self
velocify|Velocify|crm|basic
veltake_design_mcp|Veltake Design|marketing|self
veltake_studio_mcp|Veltake Studio|projects|self
venngage_mcp|Venngage|design|self
veo|Veo|ai|key
vercel|Vercel|code|key
vercel_ai_gateway|Vercel AI Gateway|ai|key
veriacta_mcp|VeriActa|other|self
verifi_email|Verifi.Email|marketing|key
verifiedemail|Verifiedemail|marketing|key
veriphone|Veriphone|code|key
verli_mcp|Verli|meetings|self
vertical_ai_mcp|Vertical AI|ai|self
veryfi|Veryfi OCR|ai|key
vestaboard|Vestaboard|chat|key
vibe|Vibe|ads|ours
vibe_prospecting_mcp|Vibe Prospecting|crm|self
vibepost_mcp|VIBEPOST|marketing|self
video_db|VideoDB|design|key
vidiq_mcp|vidIQ|design|self
vies_api|Vies Api|code|basic
viewmax_mcp|ViewMax|projects|self
vimeo|Vimeo|design|ours
viral_loops|Viral Loops|marketing|key
virkly|Virkly|data|key
virustotal|VirusTotal|code|key
visualping|Visualping|projects|key
zipir|VitrinAI Digital Studio (Zipir)|ai|key
vlm_run|VLM Run|ai|key
voicefinder_mcp|VoiceFinder|projects|self
voiceflow|Voiceflow|ai|key
voicenotes_mcp|Voicenotes|meetings|self
vonage_business_communications|Vonage Business Communications|chat|ours
vtiger|Vtiger|crm|key
wachete|Wachete|chat|key
waiverfile|Waiverfile|forms|key
wakatime|WakaTime|people|click
walter_writes_mcp|Walter Writes|ai|self
wanikani|WaniKani|forms|key
api_waterr_ai_mcp|WaterrAI|meetings|self
wati|Wati|marketing|key
wealthnow|Wealthnow|data|key
weaviate_mcp|Weaviate|data|key
web3_career|Web3 Career|people|key
webcite_mcp|Webcite|files|self
webcrawlerapi|WebCrawlerAPI|ai|key
webex_calling|Webex Calling|chat|ours
webex_contact_center|Webex Contact Center|support|ours
webflow|Webflow|design|key
webpushr|Webpushr|chat|key
webscraper_io|Webscraper io|code|key
webscraping_ai|WebScraping AI|ai|key
webshare_mcp|Webshare|sell|self
webvizio|Webvizio|projects|key
weights_and_biases|Weights & Biases|code|key
wellness_project_mcp|Wellness Project|projects|self
whatconverts|WhatConverts|chat|key
whautomate|Whautomate|ai|key
whimsical_mcp|Whimsical|data|self
whoisfreaks|Whoisfreaks|code|key
whooshly_mcp|Whooshly|data|self
whop|Whop|sell|key
wild_apricot|WildApricot|crm|ours
windsor_ai|Windsor.ai|data|key
winston_ai|Winston AI|ai|key
wise|Wise|sell|key
wisepops|Wisepops|marketing|key
wispr_flow_mcp|Wispr Flow|meetings|self
wistia|Wistia|design|key
wit_ai|Wit.ai|ai|key
withpica|withPICA|forms|key
wix|Wix|design|key
wiza|Wiza|crm|key
wolfram_alpha_api|Wolfram Alpha API|code|key
wonder_mcp|Wonder|design|self
wonderchat|Wonderchat|ai|key
woodpecker_co|Woodpecker Co|marketing|key
woop_social|WoopSocial|marketing|key
wordpress_com|WordPress.com|files|ours
words_into_music|Words into Music (Savuko)|ai|key
workable|Workable|people|key
workday|Workday|people|ours
workday_adaptive_planning|Workday Adaptive Planning|books|ours
workday_raas|Workday RaaS|people|key
workiom|Workiom|projects|key
workiz|Workiz|crm|key
workos|WorkOS|code|key
worksnaps|Worksnaps|people|key
world_news_api|World News API|data|key
wp_maps|Wp Maps|marketing|key
writer|Writer|ai|key
writingmate_mcp|Writingmate|design|self
wufoo|Wufoo|forms|key
x_mcp|X|data|ours
xata|Xata|data|key
xentropy_mcp|Xentropy|data|self
xero|Xero|books|ours
y_gy|Y gy|marketing|key
yandex|Yandex|marketing|click
ybug|Ybug|support|key
yellow_ai|Yellow.ai|ai|key
yelp|Yelp|marketing|key
ynab|YNAB|books|click
yousearch|You.com|data|key
youtube_analytics|YouTube Analytics|data|ours
youtube_transcript|YouTube Transcript|ai|key
youvik_mcp|Youvik|projects|self
zabio_mcp|Zabio|ai|self
zavus_mcp|Zavus|ai|self
zelt|Zelt|people|ours
zenrows|ZenRows|ai|key
zenserp|Zenserp|data|key
zep|Zep|ai|key
zernio_mcp|Zernio|marketing|self
zerobounce|ZeroBounce|crm|key
zigpoll|Zigpoll|forms|key
zip|Zip|books|key
zixflow|Zixflow|crm|key
zoho_calendar|Zoho Calendar|calendar|click
zoho_creator|Zoho Creator|design|click
zoho_fsm|Zoho FSM|crm|ours
zoho_mail|Zoho Mail|marketing|click
zoho_survey|Zoho Survey|forms|click
zoom_contact_center|Zoom Contact Center|support|ours
zoom_phone|Zoom Phone|chat|ours
zoom_chat|Zoom Team Chat|chat|ours
zoominfo|Zoominfo|crm|ours
zotero|Zotero|forms|key
zulip|Zulip|chat|basic
zylvie|Zylvie|sell|key
zyte_api|Zyte Api|ai|key
`;

export const BETA: readonly BetaApp[] = ROWS.trim()
  .split("\n")
  .filter(Boolean)
  .map((row) => {
    const [toolkit, name, group, by] = row.split("|");
    return { toolkit, name, group: group as AppGroup, ...SIGN_IN[by] };
  });
