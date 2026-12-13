/* La carte d'El Camino — source unique : lue par le site (navigateur) ET par le serveur (Node),
   qui recalcule toujours les prix lui-même. Pour changer un prix, ne modifier que ce fichier. */
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.MENU = m;
})(this, function () {
  const p = (n) => `assets/photos/${n}.jpg`;

  const DORITOS_FLAVORS = ['Nacho Cheese', 'Cool Ranch', 'Flamin’ Hot', 'Spicy Sweet Chili', 'Salsa Verde', 'Chile Limón', 'Sweet & Tangy BBQ'];
  const DORITOS_SIDES = [
    { id: 'guacamole', name: 'Guacamole' },
    { id: 'salsa-roja', name: 'Salsa roja' },
    { id: 'pico', name: 'Pico de gallo' },
    { id: 'queso', name: 'Queso fundido' },
    { id: 'crema', name: 'Crema citron vert' },
    { id: 'frijoles', name: 'Frijoles refritos' }
  ];

  return {
    currency: '$',
    sidePrice: 2,
    picks: ['tacos', 'burger', 'mais', 'hotdog', 'doritos', 'tequila'],
    categories: [
      {
        id: 'tapas', title: 'Tapas', label: 'Côté tapas', count: '6 plats', orderable: true,
        items: [
          { id: 'tacos', name: 'Tacos poulet guacamole', desc: 'Trois tacos de poulet grillé, guacamole maison, oignon rouge, coriandre et citron vert.', price: 37, photo: p('tacos'), tag: 'Pour 3', heat: 1 },
          { id: 'burger', name: 'Burger maïs jalapeños', desc: 'Steak haché, maïs grillé, jalapeños, cheddar fondu et sauce salsa maison, dans un pain brioché.', price: 80, photo: p('burger'), tag: 'Simple', heat: 2 },
          { id: 'burger-double', name: 'Burger maïs jalapeños — double', desc: 'La même recette avec deux steaks et double cheddar. Pour les très grosses faims.', price: 100, photo: p('burger-double'), tag: 'Double', heat: 2 },
          { id: 'mais', name: 'Maïs grillé', desc: 'Épi grillé à la braise, beurre pimenté, fromage cotija, citron vert.', price: 17, photo: p('mais'), tag: 'Street food', veg: true },
          { id: 'hotdog', name: 'Hot dog salsa & poivrons', desc: 'Saucisse grillée, sauce salsa, poivrons rôtis, oignons croustillants, pain toasté.', price: 45, photo: p('hotdog'), tag: 'Nouveau', heat: 1, isNew: true },
          {
            id: 'doritos', name: 'Doritos & accompagnements', price: 10, photo: p('doritos'), tag: '7 goûts', veg: true,
            desc: 'Le paquet à 10 $, au goût de votre choix. Ajoutez des accompagnements à 2 $ pièce.',
            flavors: DORITOS_FLAVORS, sides: DORITOS_SIDES
          }
        ]
      },
      {
        id: 'bar', title: 'Bouteilles', label: 'Côté bar · alcool', count: '12 bouteilles', orderable: true,
        items: [
          { id: 'tequila', group: 'Spiritueux', name: 'Tequila', desc: 'L’alcool phare de la maison. Bouteille servie à table avec citron vert, sel et sangrita.', price: 99, photo: p('tequila'), tag: 'Phare' },
          { id: 'whisky', group: 'Spiritueux', name: 'Whisky', desc: 'Blend rond et boisé, servi sec ou sur glace.', price: 99, photo: p('whisky') },
          { id: 'rhum', group: 'Spiritueux', name: 'Rhum', desc: 'Rhum ambré cubain, vanille, épices douces, canne grillée.', price: 99, photo: p('rhum') },
          { id: 'cognac', group: 'Spiritueux', name: 'Cognac', desc: 'Fruits secs, vanille, finale longue. À déguster lentement.', price: 99, photo: p('cognac') },
          { id: 'ruinart', group: 'Champagnes', name: 'Champagne Ruinart', desc: 'Bouteille de 75 cl. Fine bulle, agrumes et brioche.', price: 750, photo: p('ruinart') },
          { id: 'dom-perignon', group: 'Champagnes', name: 'Dom Pérignon', desc: 'Bouteille de 75 cl. Le grand millésime, pour les grandes soirées.', price: 1450, photo: p('dom-perignon'), tag: 'Prestige' },
          { id: 'vin-tennessee', group: 'Vins rouges', name: 'Cuvée du Tennessee', desc: 'Cabernet-syrah. Fruits noirs, poivre, notes de chêne fumé.', price: 68, photo: p('vin-r1') },
          { id: 'vin-smoky', group: 'Vins rouges', name: 'Cuvée Smoky Mountains', desc: 'Merlot-zinfandel. Cerise, cacao, vanille, tanins souples.', price: 79, photo: p('vin-r2') },
          { id: 'vin-littleriver', group: 'Vins rouges', name: 'Cuvée Little River', desc: 'Malbec-tempranillo. Prune, épices douces, finale veloutée.', price: 89, photo: p('vin-r3') },
          { id: 'vin-cadescove', group: 'Vins blancs', name: 'Cuvée Cades Cove', desc: 'Chardonnay. Poire, beurre frais, touche vanillée.', price: 58, photo: p('vin-b1') },
          { id: 'vin-magnolia', group: 'Vins blancs', name: 'Cuvée Magnolia', desc: 'Sauvignon blanc. Agrumes, herbe coupée, tension minérale.', price: 66, photo: p('vin-b2') },
          { id: 'vin-blount', group: 'Vins blancs', name: 'Cuvée Blount County', desc: 'Viognier. Pêche blanche, fleur d’oranger, rondeur.', price: 74, photo: p('vin-b3') }
        ]
      },
      {
        id: 'cocktails', title: 'Cocktails', label: 'Côté bar · cocktails', count: '3 cocktails', orderable: true,
        items: [
          { id: 'mojito', name: 'Mojito', desc: 'Rhum blanc, menthe fraîche, citron vert, sucre de canne, eau gazeuse.', price: 20, photo: p('mojito') },
          { id: 'colada', name: 'Piña colada', desc: 'Rhum, crème de coco, ananas frais, glace pilée.', price: 20, photo: p('colada') },
          { id: 'jour', name: 'Cocktail du jour', desc: 'Selon l’humeur du barman. Posez la question, il improvise.', price: 30, photo: p('jour'), tag: 'Surprise', isNew: true }
        ]
      },
      {
        id: 'soft', title: 'Soft', label: 'Côté soft', count: '6 boissons', orderable: true,
        items: [
          { id: 'coca', name: 'Coca-Cola', desc: 'Bien frais, avec des glaçons.', price: 7, photo: p('coca') },
          { id: 'icetea', name: 'Ice tea', desc: 'Thé glacé maison, pêche et citron.', price: 7, photo: p('icetea') },
          { id: 'jus', name: 'Jus de fruits', desc: 'Orange, pomme, ananas, pamplemousse… demandez ce qu’il y a.', price: 10, photo: p('jus') },
          { id: 'limonade', name: 'Limonade maison', desc: 'Citron pressé, menthe, sucre de canne.', price: 8, photo: p('limonade') },
          { id: 'jamaica', name: 'Agua de jamaica', desc: 'Hibiscus infusé, citron vert, glace.', price: 8, photo: p('jamaica'), veg: true },
          { id: 'eau', name: 'Eau pétillante', desc: 'Bouteille de 50 cl, bien glacée.', price: 6, photo: p('eau') }
        ]
      },
      {
        id: 'special', title: 'Spécial', label: 'Côté spécial', count: '2 plats', orderable: true,
        items: [
          { id: 'lombardo', name: 'Spécial Lombardo', desc: 'Préparé aux herbes fraîches.', price: 200, photo: p('doritos') },
          { id: 'pizzette', name: 'Pizzette Farine C55', desc: 'Pizzette sur pâte à la farine C55.', price: 140, photo: p('tacos') }
        ]
      }
    ],
    find(id) {
      for (const c of this.categories) for (const it of c.items) if (it.id === id) return Object.assign({ cat: c.id, orderable: !!c.orderable }, it);
      return null;
    }
  };
});
