const KAHANI_GENRES=['Love / Romantic','Horror / Paranormal','Suspense / Mystery','Emotional / Family','Inspirational / Struggle-to-Success','Social / Twist Ending'];

const EXTRA_LOCATIONS=[
  ['gujarat-ahmedabad-navrangpura','Gujarat','Ahmedabad','Navrangpura'],
  ['punjab-ludhiana-sarabha-nagar','Punjab','Ludhiana','Sarabha Nagar'],
  ['haryana-gurugram-sector-56','Haryana','Gurugram','Sector 56'],
  ['odisha-bhubaneswar-saheed-nagar','Odisha','Bhubaneswar','Saheed Nagar'],
  ['assam-guwahati-paltan-bazaar','Assam','Guwahati','Paltan Bazaar'],
  ['chhattisgarh-raipur-shankar-nagar','Chhattisgarh','Raipur','Shankar Nagar'],
  ['kerala-kochi-fort-kochi','Kerala','Kochi','Fort Kochi'],
  ['karnataka-bengaluru-jayanagar','Karnataka','Bengaluru','Jayanagar'],
  ['telangana-hyderabad-ameerpet','Telangana','Hyderabad','Ameerpet'],
  ['tamil-nadu-chennai-adyar','Tamil Nadu','Chennai','Adyar'],
  ['andhra-pradesh-vijayawada-benz-circle','Andhra Pradesh','Vijayawada','Benz Circle'],
  ['himachal-pradesh-shimla-mall-road','Himachal Pradesh','Shimla','Mall Road'],
  ['uttarakhand-dehradun-rajpur-road','Uttarakhand','Dehradun','Rajpur Road'],
  ['goa-panaji-fontainhas','Goa','Panaji','Fontainhas'],
  ['tripura-agartala-battala','Tripura','Agartala','Battala'],
  ['meghalaya-shillong-police-bazaar','Meghalaya','Shillong','Police Bazaar'],
  ['manipur-imphal-thangal-bazaar','Manipur','Imphal','Thangal Bazaar'],
  ['nagaland-kohima-local-market','Nagaland','Kohima','Local Market'],
  ['sikkim-gangtok-mg-marg','Sikkim','Gangtok','MG Marg'],
  ['arunachal-pradesh-itanagar-ganga-market','Arunachal Pradesh','Itanagar','Ganga Market'],
  ['mizoram-aizawl-bara-bazaar','Mizoram','Aizawl','Bara Bazaar'],
  ['delhi-delhi-dwarka','Delhi','Delhi','Dwarka']
].map(([id,state,city,area])=>({id,state,city,area}));

const HINDI={
  states:{'Jharkhand':'झारखंड','Bihar':'बिहार','Uttar Pradesh':'उत्तर प्रदेश','Madhya Pradesh':'मध्य प्रदेश','Rajasthan':'राजस्थान','Delhi':'दिल्ली','Maharashtra':'महाराष्ट्र','West Bengal':'पश्चिम बंगाल','Gujarat':'गुजरात','Punjab':'पंजाब','Haryana':'हरियाणा','Odisha':'ओडिशा','Assam':'असम','Chhattisgarh':'छत्तीसगढ़','Kerala':'केरल','Karnataka':'कर्नाटक','Telangana':'तेलंगाना','Tamil Nadu':'तमिलनाडु','Andhra Pradesh':'आंध्र प्रदेश','Himachal Pradesh':'हिमाचल प्रदेश','Uttarakhand':'उत्तराखंड','Goa':'गोवा','Tripura':'त्रिपुरा','Meghalaya':'मेघालय','Manipur':'मणिपुर','Nagaland':'नागालैंड','Sikkim':'सिक्किम','Arunachal Pradesh':'अरुणाचल प्रदेश','Mizoram':'मिजोरम'},
  places:{'Delhi':'दिल्ली','Dhanbad':'धनबाद','Hirapur':'हीरापुर','Bank More':'बैंक मोड़','Saraidhela':'सरायढेला','Jharia':'झरिया','Govindpur':'गोविंदपुर','Housing Colony':'हाउसिंग कॉलोनी','Ranchi':'रांची','Lalpur':'लालपुर','Kanke':'कांके','Doranda':'डोरंडा','Hindpiri':'हिंदपीढ़ी','Jamshedpur':'जमशेदपुर','Bistupur':'बिष्टुपुर','Sakchi':'साकची','Kadma':'कदमा','Bokaro':'बोकारो','Sector 4':'सेक्टर चार','Chas':'चास','Deoghar':'देवघर','Tower Chowk':'टावर चौक','Jasidih':'जसीडीह','Hazaribagh':'हजारीबाग','Matwari':'मटवारी','Giridih':'गिरिडीह','Barganda':'बरगंडा','Patna':'पटना','Kankarbagh':'कंकड़बाग','Boring Road':'बोरिंग रोड','Rajendra Nagar':'राजेंद्र नगर','Danapur':'दानापुर','Gaya':'गया','Civil Lines':'सिविल लाइंस','Muzaffarpur':'मुजफ्फरपुर','Mithanpura':'मिठनपुरा','Bhagalpur':'भागलपुर','Adampur':'आदमपुर','Darbhanga':'दरभंगा','Laheriasarai':'लहेरियासराय','Purnia':'पूर्णिया','Rambagh':'रामबाग','Varanasi':'वाराणसी','Lanka':'लंका','Godowlia':'गोदौलिया','Assi':'अस्सी','Prayagraj':'प्रयागराज','Katra':'कटरा','Lucknow':'लखनऊ','Gomti Nagar':'गोमती नगर','Hazratganj':'हजरतगंज','Aminabad':'अमीनाबाद','Kanpur':'कानपुर','Swaroop Nagar':'स्वरूप नगर','Kidwai Nagar':'किदवई नगर','Gorakhpur':'गोरखपुर','Golghar':'गोलघर','Agra':'आगरा','Sikandra':'सिकंदरा','Indore':'इंदौर','Vijay Nagar':'विजय नगर','Bhopal':'भोपाल','MP Nagar':'एमपी नगर','Jaipur':'जयपुर','Malviya Nagar':'मालवीय नगर','Kota':'कोटा','Talwandi':'तलवंडी','Laxmi Nagar':'लक्ष्मी नगर','Rohini':'रोहिणी','Mumbai':'मुंबई','Dadar':'दादर','Borivali':'बोरीवली','Pune':'पुणे','Kothrud':'कोथरूड','Kolkata':'कोलकाता','Howrah':'हावड़ा','Salt Lake':'सॉल्ट लेक','New Town':'न्यू टाउन','Ahmedabad':'अहमदाबाद','Navrangpura':'नवरंगपुरा','Ludhiana':'लुधियाना','Sarabha Nagar':'सराभा नगर','Gurugram':'गुरुग्राम','Bhubaneswar':'भुवनेश्वर','Saheed Nagar':'शहीद नगर','Guwahati':'गुवाहाटी','Paltan Bazaar':'पलटन बाजार','Raipur':'रायपुर','Shankar Nagar':'शंकर नगर','Kochi':'कोच्चि','Fort Kochi':'फोर्ट कोच्चि','Bengaluru':'बेंगलुरु','Jayanagar':'जयनगर','Hyderabad':'हैदराबाद','Ameerpet':'अमीरपेट','Chennai':'चेन्नई','Adyar':'अडयार','Vijayawada':'विजयवाड़ा','Benz Circle':'बेंज सर्कल','Shimla':'शिमला','Mall Road':'मॉल रोड','Dehradun':'देहरादून','Rajpur Road':'राजपुर रोड','Panaji':'पणजी','Fontainhas':'फोंटेनहास','Agartala':'अगरतला','Battala':'बटतला','Shillong':'शिलांग','Police Bazaar':'पुलिस बाजार','Imphal':'इंफाल','Thangal Bazaar':'थंगल बाजार','Kohima':'कोहिमा','Local Market':'स्थानीय बाजार','Gangtok':'गंगटोक','MG Marg':'एमजी मार्ग','Itanagar':'ईटानगर','Ganga Market':'गंगा मार्केट','Aizawl':'आइजोल','Bara Bazaar':'बड़ा बाजार'}
};
const GENRE_HI={
  'Love / Romantic':['प्रेम','दिल की अनोखी बात'],
  'Horror / Paranormal':['डरावनी','उस रात का राज'],
  'Suspense / Mystery':['रहस्यमयी','छिपा हुआ सच'],
  'Emotional / Family':['पारिवारिक','रिश्तों की ताकत'],
  'Inspirational / Struggle-to-Success':['प्रेरणादायक','मेहनत का फल'],
  'Social / Twist Ending':['सामाजिक','एक अनोखा मोड़']
};
const LOCAL_FLAVOR={
  'Dhanbad|Hirapur':'रिहायशी गलियाँ, छोटी दुकानें, कॉलेज रोड और शाम की आम आवाजाही; यहाँ कोयला खदान का दृश्य न जोड़ें।',
  'Dhanbad|Bank More':'व्यस्त बाजार, बसों की आवाजाही और दुकानों के बीच की रोजमर्रा की हलचल।',
  'Mumbai|Dadar':'लोकल ट्रेन का सफर, दादर की भीड़भरी सड़कें और समुद्र की ओर से आती हवा।',
  'Mumbai|Borivali':'स्टेशन के आसपास की भीड़, सोसायटी की गलियाँ और रोज का लोकल सफर।',
  'Varanasi|Lanka':'विश्वविद्यालय के पास छात्र जीवन, चाय की दुकानें और गलियों की रोजमर्रा की रौनक।',
  'Varanasi|Godowlia':'पुराने बाजार की संकरी गलियाँ, दुकानों की आवाजें और घाट की ओर जाती सड़कें।',
  'Patna|Kankarbagh':'रिहायशी मोहल्ले, कोचिंग की राह, छोटी दुकानें और दोस्तों की चाय पर बातचीत।',
  'Patna|Boring Road':'कैफे, बाजार, भीड़भरी सड़कें और शाम को मिलने-जुलने की आम जगहें।',
  'Jaipur|Malviya Nagar':'आधुनिक बाजार, कैफे और आसपास के पुराने शहर की रंगीन गलियाँ।'
};
export function kahaniSetting(location){return LOCAL_FLAVOR[location.city+'|'+location.area]||location.area+' की रिहायशी गलियाँ, स्थानीय बाजार, रोज का सफर और लोगों की साधारण बातचीत; जगह की पहचान के मुताबिक दृश्य रखें, बिना बनावटी स्थानीय रूढ़ियों के।';}
export function kahaniHindiGenre(genre){return (GENRE_HI[genre]||['कहानी','एक नया मोड़'])[0];}
export function kahaniHindiTitle(location,genre){const state=HINDI.states[location.state]||location.state;const city=HINDI.places[location.city]||location.city;const area=HINDI.places[location.area]||location.area;const phrases=GENRE_HI[genre]||['कहानी','एक नया मोड़'];const place=city===state?area:city+' ('+area+')';return (state+' के '+place+' की '+phrases[0]+' कहानी: '+phrases[1]).replace(/(\p{L}[\p{L}\p{M}]*)(\s+\1)+/giu,'$1').replace(/\s+/g,' ').trim();}
export function chooseKahani(locations,state={usedIds:[],lastGenre:null,lastState:null}){
 const all=[...locations,...EXTRA_LOCATIONS].filter((x,i,a)=>a.findIndex(y=>y.id===x.id)===i);
 let used=new Set(state.usedIds||[]);let available=all.filter(x=>!used.has(x.id));
 if(!available.length){used.clear();available=all;}
 let lastState=state.lastState;
 if(!lastState&&state.usedIds?.length){lastState=all.find(x=>x.id===state.usedIds[state.usedIds.length-1])?.state||null;}
 const states=[...new Set(available.map(x=>x.state))];
 let location;
 if(lastState&&states.length>1){const previous=states.indexOf(lastState);const nextState=states[(previous<0?0:previous+1)%states.length];location=available.find(x=>x.state===nextState);}
 location ||=available[0];
 used.add(location.id);
 const genres=KAHANI_GENRES.filter(x=>x!==state.lastGenre);
 const genre=genres[(state.usedIds?.length||0)%genres.length];
 return {location,genre,nextState:{usedIds:[...used],lastGenre:genre,lastState:location.state,updatedAt:new Date().toISOString()}};
}
export function kahaniMood(g){
 if(g.startsWith('Love'))return 'Photorealistic candid editorial photograph of a young Indian couple (a man and a woman) sharing a warm everyday moment in an Indian café, park, balcony, or rain-wet lane; modest natural clothing, authentic Indian setting, cinematic warm evening light.';
 if(g.startsWith('Horror'))return 'Photorealistic moody foggy night lane in India or silhouette of an old Indian home, atmospheric but realistic.';
 if(g.startsWith('Suspense'))return 'Photorealistic rain-wet quiet Indian street at dusk with a distant lone silhouette, cinematic and realistic.';
 if(g.startsWith('Emotional'))return 'Photorealistic candid Indian family moment at home, mother and son or father and daughter, warm natural light.';
 if(g.startsWith('Inspirational'))return 'Photorealistic determined young Indian person studying or working in a modest town setting, natural light.';
 return 'Photorealistic everyday Indian neighborhood and people, candid documentary style, natural light.';
}
