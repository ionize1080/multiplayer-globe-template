// WMO weather interpretation codes returned by Open-Meteo. Never infer a
// sky condition from the hour of day or a missing code.
export const weatherLabels:Record<number,string>={
 0:'晴',1:'大部晴朗',2:'局部多云',3:'阴',45:'雾',48:'雾凇',
 51:'毛毛雨',53:'毛毛雨',55:'毛毛雨',56:'冻毛毛雨',57:'冻毛毛雨',
 61:'小雨',63:'中雨',65:'大雨',66:'冻雨',67:'冻雨',
 71:'小雪',73:'中雪',75:'大雪',77:'雪粒',80:'阵雨',81:'阵雨',
 82:'强阵雨',85:'阵雪',86:'强阵雪',95:'雷暴',96:'雷暴伴冰雹',97:'强雷暴',99:'雷暴伴冰雹'
};
export function conditionLabel(value:unknown){
 return typeof value==='number'?weatherLabels[value]||'':'';
}
export function weatherGlyph(code:number|null|undefined,night:boolean){
 if(code==null||!conditionLabel(code))return 'unknown';
 if(code>=95)return 'storm';
 if(code>=85||code>=71&&code<=77)return 'snow';
 if(code>=51)return 'rain';
 if(code>=45)return 'fog';
 if(code>=2)return 'cloud';
 return night?'moon':'sun';
}
