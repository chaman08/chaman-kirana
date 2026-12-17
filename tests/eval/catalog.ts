/** A made-up item list as a kirana owner would type it, to try the matcher on. Includes look-alikes in other sizes and prices. */
import type { MatchProduct } from '../../src/lib/billMatch';

const LIST = `Saffola Masala Oats Classic 38g|15
Saffola Masala Oats Peppy Tomato 38g|15
Kelloggs Chocos Variety Pack 156g|
Kelloggs Chocos 9g|10
Kelloggs Corn Flakes 250g|120
Nescafe Classic 0.9g|2
Nescafe Classic 50g|190
Maggi Magic Masala Sachet 6g|5
Maggi Noodles 70g|14
Maggi Noodles 140g|28
Maggi Noodles 280g|56
Maggi Ketchup Pichkoo 80g|15
Maggi Ketchup 500g|130
Polo Mini Jar|2
Parle Happy Happy Cookies 80g|10
Parle-G 56g|5
Parle-G 90g|10
Parle-G 800g|90
Dove Shampoo Healthy Growing|2
Dove Shampoo|2
Dove Soap 50g|35
Yippee Noodles Magic Masala 48g|10
Yippee Noodles 240g|50
Silver Coin Atta 1kg|50
Silver Coin Atta 5kg|240
Silver Coin Atta 10kg|460
Silver Coin Poha Thin 1kg|75
Aashirvaad Atta 5kg|280
Cadbury Shots|2
Cadbury Dairy Milk|5
Cadbury Dairy Milk|10
Cadbury Dairy Milk Silk|80
Cadbury Crispello 13g|10
Nestle Munch|5
Nestle Munch|10
Lifebuoy Soap|10
Lifebuoy Soap|35
Vim Dishwash Gel 125ml|30
Vim Dishwash Gel 250ml|60
Vim Bar|5
Vim Bar|10
Lux Fresh Glow Soap|10
Lux Soap 100g|40
Good Day Cashew|5
Good Day Cashew|10
Good Day Butter|5
Good Day Butter|10
Marie Gold|5
Marie Gold|10
Tiger Cream Elaichi|5
Tiger Cream Orange|5
Tiger Cream Chocolate|5
Tiger Krunch|5
Britannia Rusk|10
Bhujia Sev 35g|10
Bhujia Sev 17g|5
Aloo Bhujia|5
Aloo Bhujia|10
Mixture 48g|10
Khatta Meetha 28.5g|5
Khatta Meetha 60g|10
Soya Chips 20g|5
50-50 Biscuit|5
50-50 Biscuit|10
Jim Jam 57g|10
Center Fresh|1
Five Star|5
Five Star|10
Snickers|5
Bourbon 60g|10
Kasuri Methi 50g|56
Kasuri Methi 25g|32
Kashmiri Mirch 50g|65
Kashmiri Mirch 100g|126
Haldi Powder 100g|38
Colgate Paste|10
Colgate Paste|20
Colgate Paste 100g|73
Dant Kanti Paste|20
Dant Kanti Paste 100g|60
Close Up Paste|10
Parachute Oil|10
Parachute Oil|20
Parachute Oil|65
Shanti Amla Oil|20
Cinthol Soap|10
Cinthol Cool Soap|10
Head & Shoulders Shampoo|2
Ponds White Beauty Cream|10
Sargam Soap|5
Tata Agni Tea 250g|50
Tata Agni Tea 100g|20
Tata Tea Gold 250g|160
Afreen Mehndi Cone|10
Sunsilk Shampoo Black|1
Sunsilk Shampoo Pink|1
Clinic Plus Shampoo|1
Clinic Plus Egg Shampoo|1
Streax Hair Colour Black|15
Godrej Hair Colour Rich Creme|15
Godrej No 1 Soap|10
20-20 Cashew|5
Crax Tomato|5
Crax Masala|5
Curls|5
Fritts Cream & Onion|5
Poppins Roll|2
Mazelo Sweet & Sour|1
Rin Advanced Soap|10
Rin Supreme Bar|10
Surf Excel|10
Surf Excel 1kg|140
Fevikwik|5
Kurkure Masala Munch 18g|5
Kurkure Masala Munch 41.5g|10
Uncle Chips Spicy Treat 26.5g|10
Iodised Salt 1kg|28
Tata Salt 1kg|28
Sugar (loose)|46
Basmati Rice (loose)|110`;

export const CATALOG: MatchProduct[] = LIST.split('\n').map((row, i) => {
  const [name, mrp] = row.split('|');
  return { id: `${name}|${mrp}#${i}`, name_en: name!, name_hi: '', mrp: Math.round(Number(mrp) * 100), is_loose: /loose/.test(name!) };
});
export const idOf = (item: string) => CATALOG.find((p) => p.id.startsWith(`${item}#`))?.id ?? null;
